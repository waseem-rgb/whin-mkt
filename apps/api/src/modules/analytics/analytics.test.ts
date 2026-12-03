// M10-02, M10-03, M10-04 through the API: attribution by every model (credits add up exactly, one
// currency never mixed with another, the lookback window), campaign ROI that matches Cost per lead
// & ROI (M08-10) for the same range, the funnel with its filters and cohorts, the CSV exports
// (formula-safe, masked for Viewer, audited), the settings (company:edit, audited), WHIN-Finance's
// paid invoices when linked, roles, Agency brands and company isolation.
// Works on a brand, campaigns, contacts and leads this file makes (emails @attr-test.example); all
// of it is removed or archived afterwards, and the Finance, CRM and analytics settings are put back.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { permissionsOf } from '../identity/permissions.js';
import type { CompanyContext } from '../identity/session-context.js';
import { LeadRoiService } from '../leads/lead-roi.service.js';
import { AnalyticsService } from './analytics.service.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const DAY = 86_400_000;
const MODELS = ['first', 'last', 'linear', 'time_decay', 'position', 'recorded'] as const;

type Row = { key: string; leads: string; mqls: string; sqls: string; won: Record<string, string>; revenue: Record<string, string> };
type Attribution = { models: { model: string; rows: Row[]; total: Omit<Row, 'key'> }[]; touchpoints: number; currencies: string[]; paths: { id: string; name: string | null; touches: unknown[] }[] };

const cents = (text: string) => BigInt(text.replace('.', ''));

describe('Analytics: attribution, campaign ROI and funnel (M10-02, M10-03, M10-04)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  const tag = unique();
  let brand: string;
  const campaignA = randomUUID();
  const campaignB = randomUUID();
  const contacts = { c1: randomUUID(), c2: randomUUID(), c3: randomUUID() };
  const leads = { l1: randomUUID(), l2: randomUUID(), l3: randomUUID(), l4: randomUUID() };
  const spend: string[] = [];
  let from: string;
  let to: string;
  let crmBefore: string | null = null;
  let financeBefore: { id: string; status: string } | null = null;
  let settingsBefore: Record<string, unknown> | null = null;
  let desertCampaign: string | null = null;
  // M10 fix round 1: two more brands and a campaign for every brand, on days far back (no other report sees them).
  let brand2: string;
  let brand3: string;
  const campaignAll = randomUUID();
  const campaignRunning = randomUUID();
  const extraLeads = { l5: randomUUID(), l6: randomUUID(), l7: randomUUID() };
  let oldDay: string;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus Attribution ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    brand2 = (await owner.post('/v1/brands').send({ name: `Lotus Attribution two ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;
    brand3 = (await owner.post('/v1/brands').send({ name: `Lotus Attribution three ${tag}`, defaultLanguage: 'en' }).expect(201)).body.id;

    await asAdmin(async (client) => {
      // A CRM or Finance link left by an earlier test file would change where stages and revenue come from: unlink both for now.
      crmBefore = (await client.query(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID])).rows[0]?.status ?? null;
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
      financeBefore = (await client.query(`SELECT id, status FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID])).rows[0] ?? null;
      if (financeBefore) await client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE id = $1`, [financeBefore.id]);
      settingsBefore = (await client.query(`SELECT lookback_days, include_sends, default_model FROM analytics.settings WHERE tenant_id = $1`, [LOTUS_ID])).rows[0] ?? null;
      await client.query(`DELETE FROM analytics.settings WHERE tenant_id = $1`, [LOTUS_ID]);
      desertCampaign = (await client.query(`SELECT id FROM campaigns.campaigns WHERE tenant_id = $1 LIMIT 1`, [DESERT_BLOOM_ID])).rows[0]?.id ?? null;

      const ownerId = (await client.query(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_OWNER])).rows[0].id;
      const now = (await client.query<{ now: Date }>('SELECT now() AS now')).rows[0]!.now.getTime();
      const ago = (days: number) => new Date(now - days * DAY);
      const today = (await client.query<{ d: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS d FROM tenant.companies WHERE id = $1`, [LOTUS_ID])).rows[0]!.d;
      to = today;
      from = new Date(new Date(`${today}T00:00:00Z`).getTime() - 60 * DAY).toISOString().slice(0, 10);
      const spendDay = new Date(new Date(`${today}T00:00:00Z`).getTime() - 5 * DAY).toISOString().slice(0, 10);

      await client.query(`INSERT INTO campaigns.campaigns (id, tenant_id, brand_id, name, objective, budget, currency, owner_id, owner_name, status) VALUES ($1, $2, $3, $4, 'sales', 100000, 'INR', $5, 'Owner', 'running'), ($6, $2, $3, $7, 'leads', 20000, 'INR', $5, 'Owner', 'running')`, [
        campaignA,
        LOTUS_ID,
        brand,
        `=Attr Diwali ${tag}`,
        ownerId,
        campaignB,
        `Attr Search ${tag}`,
      ]);
      for (const [campaign, amount] of [
        [campaignA, '30000'],
        [campaignB, '5000'],
      ] as const) {
        spend.push((await client.query(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, campaign_id, channel) VALUES ($1, $2, $3, 'INR', 'Attr test vendor', 'actual', $4, 'ads') RETURNING id`, [LOTUS_ID, spendDay, amount, campaign])).rows[0].id);
      }
      const person = (id: string, name: string, country: string) =>
        client.query(`INSERT INTO contacts.contacts (id, tenant_id, display_name, first_name, email, country, source, brand_ids) VALUES ($1, $2, $3, $3, $4, $5, 'test', ARRAY[$6::uuid])`, [id, LOTUS_ID, name, `${id.slice(0, 8)}@attr-test.example`, country, brand]);
      await person(contacts.c1, '+Won Person', 'IN');
      await person(contacts.c2, 'Second Person', 'IN');
      await person(contacts.c3, 'Third Person', 'AE');
      const pageView = (contact: string, at: Date, campaign: string | null, utm: Record<string, string>) =>
        client.query(`INSERT INTO contacts.events (tenant_id, contact_id, type, occurred_at, channel, summary, source) VALUES ($1, $2, 'page_view', $3, 'web', $4, 'test')`, [LOTUS_ID, contact, at, JSON.stringify({ page: '/attr-test', brandId: brand, ...(campaign ? { campaignId: campaign } : {}), utm })]);
      // C1: a Google search visit for campaign B, a Meta ad lead for A, an email visit for A, then won ₹90,000.
      await pageView(contacts.c1, ago(20), campaignB, { utm_source: 'google', utm_medium: 'cpc' });
      await pageView(contacts.c1, ago(10), campaignA, { utm_source: 'newsletter', utm_medium: 'email' });
      await pageView(contacts.c3, ago(12), campaignA, { utm_source: 'google', utm_medium: 'cpc' });
      const lead = (id: string, values: Record<string, unknown>) =>
        client.query(
          `INSERT INTO pipeline.records (id, tenant_id, kind, brand_id, contact_id, title, status, stage, sales_status, source, campaign_id, utm, mql_at, sql_at, closed_at, won_amount, won_currency, created_at, updated_at)
           VALUES ($1, $2, 'lead', $3, $4, 'Attr test lead', $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $16)`,
          [id, LOTUS_ID, brand, values.contact ?? null, values.status ?? 'new', values.stage ?? 'new', values.sales ?? null, values.source, values.campaign ?? null, JSON.stringify(values.utm ?? {}), values.mql ?? null, values.sql ?? null, values.closed ?? null, values.amount ?? null, values.currency ?? null, values.created],
        );
      await lead(leads.l1, { contact: contacts.c1, status: 'won', stage: 'sql', sales: 'accepted', source: 'ad_meta', campaign: campaignA, utm: { utm_source: 'facebook', utm_medium: 'paid_social' }, mql: ago(14), sql: ago(8), closed: ago(3), amount: '90000', currency: 'INR', created: ago(15) });
      await lead(leads.l2, { contact: contacts.c2, stage: 'mql', source: 'form', utm: { utm_source: 'whatsapp', utm_medium: 'whatsapp' }, mql: ago(5), created: ago(6) });
      await lead(leads.l3, { contact: contacts.c3, status: 'won', stage: 'sql', sales: 'accepted', source: 'form', mql: ago(8), sql: ago(7), closed: ago(2), amount: '5000', currency: 'AED', created: ago(9) });
      await lead(leads.l4, { source: 'manual', campaign: campaignB, created: ago(4) });

      // CW-4: a running campaign with a budget, no spend and no lead yet: its budget counts under every model.
      await client.query(`INSERT INTO campaigns.campaigns (id, tenant_id, brand_id, name, objective, budget, currency, owner_id, owner_name, status) VALUES ($1, $2, $3, $4, 'leads', 5000, 'INR', $5, 'Owner', 'running')`, [campaignRunning, LOTUS_ID, brand, `Attr Waiting ${tag}`, ownerId]);
      // CW-3 and CW-8, 600 days back: a campaign for every brand (₹10,000 spend) with one lead in brand 2 (won
      // ₹20,000 without ever being MQL or SQL) and one in brand 3; brand 2 has another lead whose SQL is dated before its MQL.
      oldDay = new Date(new Date(`${today}T00:00:00Z`).getTime() - 600 * DAY).toISOString().slice(0, 10);
      const old = new Date(`${oldDay}T06:30:00Z`).getTime();
      await client.query(`INSERT INTO campaigns.campaigns (id, tenant_id, brand_id, name, objective, budget, currency, owner_id, owner_name, status, starts_on, ends_on) VALUES ($1, $2, NULL, $3, 'leads', 40000, 'INR', $4, 'Owner', 'completed', $5, $5)`, [campaignAll, LOTUS_ID, `Attr Every Brand ${tag}`, ownerId, oldDay]);
      spend.push((await client.query(`INSERT INTO spend.entries (tenant_id, entry_date, amount, currency, vendor, status, campaign_id, channel) VALUES ($1, $2, 10000, 'INR', 'Attr test vendor', 'actual', $3, 'ads') RETURNING id`, [LOTUS_ID, oldDay, campaignAll])).rows[0].id);
      const oldLead = (id: string, brandId: string, values: Record<string, unknown>) =>
        client.query(
          `INSERT INTO pipeline.records (id, tenant_id, kind, brand_id, title, status, stage, source, campaign_id, mql_at, sql_at, closed_at, won_amount, won_currency, created_at, updated_at)
           VALUES ($1, $2, 'lead', $3, 'Attr old lead', $4, $5, 'form', $6, $7, $8, $9, $10, $11, $12, $12)`,
          [id, LOTUS_ID, brandId, values.status ?? 'new', values.stage ?? 'new', values.campaign ?? null, values.mql ?? null, values.sql ?? null, values.closed ?? null, values.amount ?? null, values.amount ? 'INR' : null, new Date(old)],
        );
      await oldLead(extraLeads.l5, brand2, { status: 'won', campaign: campaignAll, closed: new Date(old + 3_600_000), amount: '20000' });
      await oldLead(extraLeads.l6, brand2, { stage: 'sql', mql: new Date(old + 2 * 3_600_000), sql: new Date(old + 3_600_000) });
      await oldLead(extraLeads.l7, brand3, { campaign: campaignAll });
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'finance' AND kind = 'invoice' AND external_id = $2`, [LOTUS_ID, `attr-test-${tag}`]);
      await client.query('DELETE FROM pipeline.lead_events WHERE lead_id = ANY($1::uuid[])', [Object.values(leads)]);
      await client.query('DELETE FROM pipeline.lead_events WHERE lead_id = ANY($1::uuid[])', [Object.values(extraLeads)]);
      await client.query('DELETE FROM pipeline.records WHERE id = ANY($1::uuid[])', [[...Object.values(leads), ...Object.values(extraLeads)]]);
      await client.query('DELETE FROM spend.entries WHERE id = ANY($1::uuid[])', [spend]);
      await client.query('DELETE FROM campaigns.campaigns WHERE id = ANY($1::uuid[])', [[campaignA, campaignB, campaignAll, campaignRunning]]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [Object.values(contacts)]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = ANY($1::uuid[])`, [[brand, brand2, brand3]]);
      await client.query(`DELETE FROM analytics.settings WHERE tenant_id = $1`, [LOTUS_ID]);
      if (settingsBefore) await client.query(`INSERT INTO analytics.settings (tenant_id, lookback_days, include_sends, default_model) VALUES ($1, $2, $3, $4)`, [LOTUS_ID, settingsBefore.lookback_days, settingsBefore.include_sends, settingsBefore.default_model]);
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID, crmBefore]);
      if (financeBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE id = $1`, [financeBefore.id, financeBefore.status]);
      else await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
    await app.close();
  }, 60_000);

  const attribution = async (query: Record<string, string> = {}) => (await viewer.get('/v1/analytics/attribution').query({ brandId: brand, from, to, ...query }).expect(200)).body as Attribution;
  const rowOf = (report: Attribution, model: string, key: string) => report.models.find((item) => item.model === model)!.rows.find((row) => row.key === key);

  it('attribution: each model credits the won ₹90,000 differently; every model adds up exactly; currencies stay apart', async () => {
    const report = await attribution();
    expect(report.currencies).toEqual(['INR', 'AED']);
    expect(report.touchpoints).toBe(7);
    const revenue = (model: string, key: string) => rowOf(report, model, key)?.revenue.INR ?? '0.00';
    expect([revenue('first', campaignB), revenue('first', campaignA)]).toEqual(['90000.00', '0.00']);
    expect([revenue('last', campaignB), revenue('last', campaignA)]).toEqual(['0.00', '90000.00']);
    expect([revenue('linear', campaignB), revenue('linear', campaignA)]).toEqual(['30000.00', '60000.00']);
    expect([revenue('position', campaignB), revenue('position', campaignA)]).toEqual(['36000.00', '54000.00']);
    expect([revenue('recorded', campaignB), revenue('recorded', campaignA)]).toEqual(['0.00', '90000.00']);
    // Time decay: 17, 12 and 7 days before: the newest weighs most.
    expect(cents(revenue('time_decay', campaignA))).toBeGreaterThan(cents(revenue('linear', campaignA)));
    for (const model of report.models) {
      // Credits add up to exactly the totals; the totals are the cohort's: 4 leads, 3 MQLs, 2 SQLs, ₹90,000 and AED 5,000.
      expect(model.total).toMatchObject({ leads: '4.00', mqls: '3.00', sqls: '2.00', won: { INR: '1.00', AED: '1.00' }, revenue: { INR: '90000.00', AED: '5000.00' } });
      for (const field of ['leads', 'mqls', 'sqls'] as const) expect(model.rows.reduce((sum, row) => sum + cents(row[field]), 0n)).toBe(cents(model.total[field]));
      for (const currency of ['INR', 'AED']) expect(model.rows.reduce((sum, row) => sum + cents(row.revenue[currency]!), 0n)).toBe(cents(model.total.revenue[currency]!));
    }
    // AED revenue never lands in the INR column: C3's touchpoints are campaign A's visit and its own lead (no campaign).
    expect(rowOf(report, 'linear', campaignA)?.revenue.AED).toBe('2500.00');
    expect(rowOf(report, 'linear', '_none')?.revenue).toMatchObject({ INR: '0.00', AED: '2500.00' });
    // The path of each won deal: names masked for the Viewer.
    expect(report.paths).toHaveLength(2);
    expect(report.paths.every((path) => path.name === null)).toBe(true);
    expect((await owner.get('/v1/analytics/attribution').query({ brandId: brand, from, to }).expect(200)).body.paths.map((path: { name: string }) => path.name)).toContain('+Won Person');
  });

  it('attribution by channel, and the lookback window', async () => {
    const byChannel = await attribution({ by: 'channel', model: 'linear' });
    const linear = (key: string) => rowOf(byChannel, 'linear', key)?.revenue.INR;
    expect([linear('paid_search'), linear('paid_social'), linear('email')]).toEqual(['30000.00', '30000.00', '30000.00']);
    // 4 days: nothing touched C1 between 7 and 3 days ago, so the won deal has no touchpoint in the
    // window; L1's lead (its own touch only) and half of L3's lead (A's visit 3 days before) stay with A.
    const short = await attribution({ lookbackDays: '4' });
    expect(rowOf(short, 'linear', '_no_touch')?.revenue.INR).toBe('90000.00');
    expect(rowOf(short, 'linear', campaignA)?.leads).toBe('1.50');
    await viewer.get('/v1/analytics/attribution').query({ lookbackDays: '0' }).expect(400);
    await viewer.get('/v1/analytics/attribution').query({ model: 'data_driven' }).expect(400);
  });

  it('settings: company:edit only, checked, audited; the lookback and model become the defaults', async () => {
    const first = (await viewer.get('/v1/analytics/settings').expect(200)).body;
    expect(first).toMatchObject({ lookbackDays: 30, includeSends: false, defaultModel: 'linear', halfLifeDays: 7, canEdit: false });
    await viewer.put('/v1/analytics/settings').send({ lookbackDays: 10 }).expect(403);
    const bad = (await owner.put('/v1/analytics/settings').send({ lookbackDays: 0, includeSends: 'yes', defaultModel: 'magic' }).expect(400)).body;
    expect(bad.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['defaultModel', 'includeSends', 'lookbackDays']);
    expect((await manager.put('/v1/analytics/settings').send({ lookbackDays: 5, defaultModel: 'first' }).expect(200)).body).toMatchObject({ lookbackDays: 5, defaultModel: 'first' });
    expect((await attribution()).models).toBeDefined();
    const roi = (await viewer.get('/v1/analytics/roi').query({ brandId: brand, from, to }).expect(200)).body;
    expect(roi).toMatchObject({ model: 'first', lookbackDays: 5 });
    await owner.put('/v1/analytics/settings').send({ lookbackDays: 30, defaultModel: 'linear' }).expect(200);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'analytics_settings' ORDER BY seq DESC LIMIT 2`, [LOTUS_ID])).rows.map((row) => row.action));
    expect(audit).toEqual(['update', 'create']);
  });

  it('campaign ROI: with the recorded model it matches Cost per lead & ROI (M08-10); every model keeps the same totals and spend', async () => {
    const base = (await viewer.get('/v1/lead-roi').query({ brandId: brand, from, to, by: 'campaign' }).expect(200)).body;
    const roi = (await viewer.get('/v1/analytics/roi').query({ brandId: brand, from, to, model: 'recorded' }).expect(200)).body;
    expect(roi.sources).toEqual({ spend: 'mkt', revenue: 'mkt', stages: 'mkt' });
    expect(roi.tables.map((table: { currency: string }) => table.currency)).toEqual(base.tables.map((table: { currency: string }) => table.currency));
    for (const table of base.tables) {
      const ours = roi.tables.find((item: { currency: string }) => item.currency === table.currency);
      for (const row of table.rows) {
        const match = ours.rows.find((item: { key: string }) => item.key === row.key);
        expect(match, `${table.currency} ${row.key}`).toBeDefined();
        expect({ leads: Number(match.leads), mqls: Number(match.mqls), sqls: Number(match.sqls), won: Number(match.won), revenue: match.revenue, spend: match.spend, roi: match.roi }).toEqual({ leads: row.leads, mqls: row.mqls, sqls: row.sqls, won: row.won, revenue: row.revenue, spend: row.cost, roi: row.roi });
      }
      expect({ leads: Number(ours.total.leads), revenue: ours.total.revenue, spend: ours.total.spend }).toEqual({ leads: table.total.leads, revenue: table.total.revenue, spend: table.total.cost });
    }
    const inr = roi.tables.find((table: { currency: string }) => table.currency === 'INR');
    expect(inr.rows.find((row: { key: string }) => row.key === campaignA)).toMatchObject({ budget: '100000.00', spend: '30000.00', budgetUsed: '30.0', revenue: '90000.00', roi: '200.00', roas: '3.00' });
    for (const model of MODELS) {
      const other = (await viewer.get('/v1/analytics/roi').query({ brandId: brand, from, to, model }).expect(200)).body;
      const table = other.tables.find((item: { currency: string }) => item.currency === 'INR');
      expect(table.total).toMatchObject({ leads: '4.00', revenue: '90000.00', spend: inr.total.spend });
      expect(table.rows.find((row: { key: string }) => row.key === campaignB).spend).toBe('5000.00');
    }
    const first = (await viewer.get('/v1/analytics/roi').query({ brandId: brand, from, to, model: 'first' }).expect(200)).body.tables.find((item: { currency: string }) => item.currency === 'INR');
    expect(first.rows.find((row: { key: string }) => row.key === campaignB)).toMatchObject({ revenue: '90000.00', roi: '1700.00', roas: '18.00' });
  });

  it('campaign ROI CSV: formula-safe, the won person masked for Viewer, audited', async () => {
    const full = await owner.get('/v1/analytics/roi/export.csv').query({ brandId: brand, from, to, model: 'linear' }).expect(200);
    expect(full.headers['content-type']).toContain('text/csv');
    expect(full.text).toContain(`'=Attr Diwali ${tag}`);
    expect(full.text).toContain("'+Won Person");
    const masked = await viewer.get('/v1/analytics/roi/export.csv').query({ brandId: brand, from, to, model: 'linear' }).expect(200);
    expect(masked.text).not.toContain('Won Person');
    expect(masked.text).toContain('•••');
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'campaign_roi' AND action = 'export' ORDER BY seq DESC LIMIT 2`, [LOTUS_ID])).rows.map((row) => row.after.masked));
    expect(audit).toEqual([true, false]);
  });

  it('funnel: counts, conversion, drop-off, time between stages, filters and cohorts', async () => {
    const funnel = (await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to }).expect(200)).body;
    const stage = (key: string) => funnel.stages.find((item: { key: string }) => item.key === key);
    expect(funnel.stages.map((item: { key: string }) => item.key)).toEqual(['visitors', 'leads', 'mqls', 'sqls', 'won']);
    expect(stage('leads')).toMatchObject({ count: 4, source: 'mkt' });
    expect(stage('mqls')).toMatchObject({ count: 3, rate: '75.0', dropOff: 1, medianDays: '1.0' });
    expect(stage('sqls')).toMatchObject({ count: 2, rate: '66.7', dropOff: 1 });
    expect(stage('won')).toMatchObject({ count: 2, rate: '100.0', dropOff: 0, medianDays: '5.0' });
    expect(funnel.overall).toBe('50.0');
    expect(funnel.cohorts.reduce((sum: number, item: { leads: number }) => sum + item.leads, 0)).toBe(4);
    const weekly = (await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to, cohort: 'week' }).expect(200)).body;
    expect(weekly.cohorts.every((item: { period: string }) => new Date(`${item.period}T00:00:00Z`).getUTCDay() === 1)).toBe(true);
    const byCampaign = (await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to, campaignId: campaignA }).expect(200)).body;
    expect(byCampaign.stages[1].count).toBe(1);
    expect(byCampaign.visitorsFiltered).toBe(true);
    expect(byCampaign.stages[1].rate).toBeNull();
    expect((await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to, source: 'form' }).expect(200)).body.stages[1].count).toBe(2);
    expect((await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to, country: 'AE' }).expect(200)).body.stages[1].count).toBe(1);
    expect((await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to, channel: 'paid_social' }).expect(200)).body.stages[1].count).toBe(1);
    await viewer.get('/v1/analytics/funnel').query({ source: 'nowhere' }).expect(400);
    await viewer.get('/v1/analytics/funnel').query({ country: 'India' }).expect(400);
    if (desertCampaign) await viewer.get('/v1/analytics/funnel').query({ campaignId: desertCampaign }).expect(404);
    const csv = await viewer.get('/v1/analytics/funnel/export.csv').query({ brandId: brand, from, to }).expect(200);
    expect(csv.text).toContain('mqls,3,mkt,75.0,1,1.0');
    const audit = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE tenant_id = $1 AND record_type = 'funnel' AND action = 'export'`, [LOTUS_ID])).rows[0].n);
    expect(audit).toBeGreaterThanOrEqual(1);
  });

  it('with WHIN-Finance linked, revenue is the paid part of its invoices (ROI still matches M08-10) and the funnel adds "paid"', async () => {
    await asAdmin(async (client) => {
      if (financeBefore) await client.query(`UPDATE integrations.connections SET status = 'connected' WHERE id = $1`, [financeBefore.id]);
      else await client.query(`INSERT INTO integrations.connections (tenant_id, system, mode, status) VALUES ($1, 'finance', 'mock', 'connected')`, [LOTUS_ID]);
      const invoice = { id: `attr-test-${tag}`, number: `INV-ATTR-${tag}`, status: 'partly_paid', date: '2020-01-01', dueDate: '2020-02-01', total: { amount: '80000.00', currency: 'INR' }, amountDue: { amount: '20000.00', currency: 'INR' }, marketingReference: `lead:${leads.l1}`, customerId: 'cust-attr', contactEmail: null, costCentreCode: null };
      // Dated on or after the lead (WD-87): today.
      invoice.date = to;
      await client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'finance', 'invoice', $2, $3)`, [LOTUS_ID, invoice.id, JSON.stringify(invoice)]);
    });
    const base = (await viewer.get('/v1/lead-roi').query({ brandId: brand, from, to, by: 'campaign' }).expect(200)).body;
    const roi = (await viewer.get('/v1/analytics/roi').query({ brandId: brand, from, to, model: 'recorded' }).expect(200)).body;
    expect(roi.sources.revenue).toBe('finance');
    const baseA = base.tables.find((table: { currency: string }) => table.currency === 'INR').rows.find((row: { key: string }) => row.key === campaignA);
    const ourA = roi.tables.find((table: { currency: string }) => table.currency === 'INR').rows.find((row: { key: string }) => row.key === campaignA);
    expect(ourA.revenue).toBe(baseA.revenue);
    expect(ourA.revenue).toBe('60000.00');
    const linear = (await viewer.get('/v1/analytics/attribution').query({ brandId: brand, from, to }).expect(200)).body as Attribution;
    expect(linear.models.find((item) => item.model === 'linear')!.total.revenue.INR).toBe('60000.00');
    const funnel = (await viewer.get('/v1/analytics/funnel').query({ brandId: brand, from, to }).expect(200)).body;
    expect(funnel.stages.at(-1)).toMatchObject({ key: 'paid', count: 1, source: 'finance' });
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'finance' AND kind = 'invoice' AND external_id = $2`, [LOTUS_ID, `attr-test-${tag}`]);
      await client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'finance'`, [LOTUS_ID]);
    });
  });


  // ------------------------------------------------------------ M10 fix round 1

  /** The money fields that must never reach someone without budget:view. */
  const MONEY_KEYS = ['budget', 'spend', 'budgetUsed', 'revenue', 'roi', 'roas', 'cost', 'costPerLead', 'costPerMql', 'costPerSql', 'costPerWon', 'amount'];
  const moneyKeysIn = (value: unknown): string[] => {
    if (Array.isArray(value)) return value.flatMap(moneyKeysIn);
    if (value && typeof value === 'object') return Object.entries(value).flatMap(([key, inner]) => [...(MONEY_KEYS.includes(key) && inner !== null ? [key] : []), ...moneyKeysIn(inner)]);
    return [];
  };

  it('MF-1: Agency (no budget:view) gets counts but no money from Campaign ROI, Attribution, Cost per lead & ROI and their CSVs', async () => {
    const roi = (await agency.get('/v1/analytics/roi').expect(200)).body;
    expect(roi.moneyVisible).toBe(false);
    expect(roi.tables.length).toBeGreaterThan(0);
    expect(roi.tables.every((table: { chart: unknown }) => table.chart === null)).toBe(true);
    expect(moneyKeysIn(roi.tables)).toEqual([]);
    expect(roi.tables[0].total).toHaveProperty('leads');
    const roiCsv = (await agency.get('/v1/analytics/roi/export.csv').expect(200)).text;
    expect(roiCsv).toContain('campaign,name,currency,leads,mqls,sqls,won');
    expect(roiCsv).not.toMatch(/spend|revenue|budget|roi_percent|roas/);
    const attribution = (await agency.get('/v1/analytics/attribution').expect(200)).body;
    expect(attribution.moneyVisible).toBe(false);
    for (const model of attribution.models) {
      expect(model.total).not.toHaveProperty('revenue');
      expect(model.total).toHaveProperty('won');
      for (const row of model.rows) expect(row).not.toHaveProperty('revenue');
    }
    expect(attribution.paths.every((path: { revenue: unknown }) => path.revenue === null)).toBe(true);
    const leadRoi = (await agency.get('/v1/lead-roi').query({ by: 'campaign' }).expect(200)).body;
    expect(leadRoi.moneyVisible).toBe(false);
    expect(moneyKeysIn(leadRoi.tables)).toEqual([]);
    expect(moneyKeysIn(leadRoi.wonDeals)).toEqual([]);
    expect(leadRoi.tables.every((table: { chart: unknown }) => table.chart === null)).toBe(true);
    const leadCsv = (await agency.get('/v1/lead-roi/export.csv').expect(200)).text;
    expect(leadCsv).not.toMatch(/cost|revenue|roi_percent|amount/);
    expect((await agency.get('/v1/lead-roi/costs').expect(200)).body).toEqual({ items: [], canEdit: false, moneyVisible: false });
    // The same reports keep their money for the Owner.
    const own = (await owner.get('/v1/analytics/roi').expect(200)).body;
    expect(own.moneyVisible).toBe(true);
    expect(moneyKeysIn(own.tables).length).toBeGreaterThan(0);
  });

  it('MF-1: the rule is the budget:view permission itself (a Viewer role without it gets no money)', async () => {
    const viewerId = await asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM identity.users WHERE email = $1`, [LOTUS_VIEWER])).rows[0]!.id);
    const withBudget: CompanyContext = { tenantId: LOTUS_ID, role: 'viewer', userId: viewerId, userName: 'Viewer', permissions: permissionsOf('viewer'), brandIds: null };
    const withoutBudget: CompanyContext = { ...withBudget, permissions: permissionsOf('viewer').filter((permission) => permission !== 'budget:view') };
    const analytics = app.get(AnalyticsService);
    const leadRoi = app.get(LeadRoiService);
    const query = { brandId: brand, from, to, model: 'linear' };
    const full = await analytics.campaignRoi(withBudget, query);
    const bare = await analytics.campaignRoi(withoutBudget, query);
    const rowA = (report: typeof full) => report.tables.find((table) => table.currency === 'INR')!.rows.find((row) => row.key === campaignA)!;
    expect(rowA(full)).toMatchObject({ spend: '30000.00', budget: '100000.00' });
    expect(rowA(bare)).toEqual({ key: campaignA, label: `=Attr Diwali ${tag}`, leads: rowA(full).leads, mqls: rowA(full).mqls, sqls: rowA(full).sqls, won: rowA(full).won });
    expect(full.moneyVisible).toBe(true);
    expect(bare.moneyVisible).toBe(false);
    const credits = await analytics.attribution(withoutBudget, { brandId: brand, from, to });
    expect(moneyKeysIn(credits.models)).toEqual([]);
    expect(credits.models[0]!.total.won).toMatchObject({ INR: '1.00', AED: '1.00' });
    expect((await analytics.campaignRoiCsv(withoutBudget, query)).csv).not.toContain('30000.00');
    const base = await leadRoi.report(withoutBudget, { brandId: brand, from, to, by: 'campaign' });
    expect(moneyKeysIn(base.tables)).toEqual([]);
    expect((await leadRoi.exportCsv(withoutBudget, { brandId: brand, from, to })).csv).not.toMatch(/90000|cost/);
    expect((await leadRoi.costs(withoutBudget, {})).items).toEqual([]);
  });

  it('CW-3: a campaign for every brand: spend shared pro rata by its leads in the brands shown, like its revenue credit', async () => {
    const window = { from: oldDay, to: oldDay, by: 'campaign' };
    const rowOfAll = (report: { tables: { currency: string; rows: { key: string; cost?: string; revenue?: string; roi?: string | null }[] }[] }) => report.tables.find((table) => table.currency === 'INR')!.rows.find((row) => row.key === campaignAll);
    const whole = (await owner.get('/v1/lead-roi').query(window).expect(200)).body;
    expect(rowOfAll(whole)).toMatchObject({ cost: '10000.00', revenue: '20000.00', roi: '100.00' });
    // One lead of two is in brand 2: half the spend, and all of the revenue that brand earned.
    const two = (await owner.get('/v1/lead-roi').query({ ...window, brandId: brand2 }).expect(200)).body;
    expect(rowOfAll(two)).toMatchObject({ cost: '5000.00', revenue: '20000.00', roi: '300.00' });
    const three = (await owner.get('/v1/lead-roi').query({ ...window, brandId: brand3 }).expect(200)).body;
    expect(rowOfAll(three)).toMatchObject({ cost: '5000.00', revenue: '0.00' });
    // Campaign ROI uses the same spend.
    const roi = (await owner.get('/v1/analytics/roi').query({ from: oldDay, to: oldDay, brandId: brand2, model: 'recorded' }).expect(200)).body;
    expect(roi.tables.find((table: { currency: string }) => table.currency === 'INR').rows.find((row: { key: string }) => row.key === campaignAll)).toMatchObject({ spend: '5000.00', revenue: '20000.00' });
    // A brand with none of its leads gets none of its spend.
    expect(rowOfAll((await owner.get('/v1/lead-roi').query({ ...window, brandId: brand }).expect(200)).body)).toBeUndefined();
  });

  it('CW-4: the total budget on Campaign ROI is the same under every model (campaigns that ran in the range or spent in it)', async () => {
    const totals = new Set<string>();
    for (const model of MODELS) {
      const table = (await owner.get('/v1/analytics/roi').query({ brandId: brand, from, to, model }).expect(200)).body.tables.find((item: { currency: string }) => item.currency === 'INR');
      totals.add(`${table.total.budget} ${table.total.budgetUsed}`);
      expect(table.rows.find((row: { key: string }) => row.key === campaignRunning)).toMatchObject({ budget: '5000.00', spend: '0.00' });
    }
    expect([...totals]).toEqual(['125000.00 28.0']);
  });

  it("CW-5: the CSV lead_created date is the company's local date", async () => {
    const created = await asAdmin(async (client) => (await client.query<{ d: string }>(`SELECT (created_at AT TIME ZONE 'Asia/Kolkata')::date::text AS d FROM pipeline.records WHERE id = $1`, [leads.l1])).rows[0]!.d);
    for (const path of ['/v1/analytics/roi/export.csv', '/v1/lead-roi/export.csv']) {
      const csv = (await owner.get(path).query({ brandId: brand, from, to }).expect(200)).text;
      const line = csv.split('\r\n').find((item) => item.startsWith(leads.l1))!;
      expect(line.split(',')[1], path).toBe(created);
    }
  });

  it('CW-8: the funnel never shows a negative time or a rate above 100 %; a stage reached without the one before is counted as skipped', async () => {
    const funnel = (await owner.get('/v1/analytics/funnel').query({ brandId: brand2, from: oldDay, to: oldDay }).expect(200)).body;
    const stage = (key: string) => funnel.stages.find((item: { key: string }) => item.key === key);
    expect(stage('leads')).toMatchObject({ count: 2 });
    expect(stage('sqls')).toMatchObject({ count: 1, rate: '100.0', medianDays: '0.0', skipped: 0 });
    // The won lead never was MQL or SQL: it counts as won, but SQL → won is 0 %, and 1 is "skipped".
    expect(stage('won')).toMatchObject({ count: 1, rate: '0.0', dropOff: 1, skipped: 1 });
    for (const item of funnel.stages) if (item.rate !== null) expect(Number(item.rate)).toBeLessThanOrEqual(100);
  });

  it('Agency and other companies cannot see a brand that is not theirs (404)', async () => {
    await agency.get('/v1/analytics/attribution').query({ brandId: brand }).expect(404);
    await agency.get('/v1/analytics/roi').query({ brandId: brand }).expect(404);
    await desert.get('/v1/analytics/attribution').query({ brandId: brand }).expect(404);
    await desert.get('/v1/analytics/roi').query({ brandId: brand }).expect(404);
    await desert.get('/v1/analytics/funnel').query({ brandId: brand }).expect(404);
    await desert.get('/v1/analytics/funnel').query({ campaignId: campaignA }).expect(404);
    const own = (await desert.get('/v1/analytics/roi').expect(200)).body;
    expect(own.companyCurrency).toBe('AED');
    expect(JSON.stringify(own)).not.toContain(brand);
    expect(JSON.stringify(own)).not.toContain(campaignA);
    const desertHad = await asAdmin(async (client) => (await client.query(`SELECT 1 FROM analytics.settings WHERE tenant_id = $1`, [DESERT_BLOOM_ID])).rowCount);
    if (!desertHad) {
      // Desert Bloom's own settings are its own: changing them never touches Lotus.
      await desert.put('/v1/analytics/settings').send({ lookbackDays: 60 }).expect(200);
      expect((await owner.get('/v1/analytics/settings').expect(200)).body.lookbackDays).toBe(30);
      await asAdmin((client) => client.query(`DELETE FROM analytics.settings WHERE tenant_id = $1`, [DESERT_BLOOM_ID]));
    }
  });
});
