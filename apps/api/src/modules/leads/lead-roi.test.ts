// M08-10 through the API: the amount typed on "Won" (and corrected later), costs typed per source
// and month (budget:edit, audited, removed but kept), the report by source and by campaign for a
// date range and brand with cost per lead / MQL / SQL / won deal, revenue and ROI, one table per
// currency (never added together), the CSV export (formula-safe, the won person masked for Viewer,
// audited), roles, Agency brands and company isolation. Works without WHIN-Finance.
// Works on a brand this file makes; everything it makes is archived or removed afterwards. Phone
// numbers here start +91 97340 (no other test uses them).
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { signWebhookBody } from '../integrations/webhook-signature.js';

const unique = () => Math.random().toString(36).slice(2, 8);
const phone = () => `+9197340${String(Math.floor(Math.random() * 100_000)).padStart(5, '0')}`;

describe('Cost per lead and ROI by lead source (M08-10)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let brand: string;
  let connection: { id: string; secret: string };
  const leads: string[] = [];
  const costs: string[] = [];
  let today: string;
  let month: string;

  const deliver = async (payload: Record<string, unknown>) => {
    const body = JSON.stringify(payload);
    const result = await request(app.getHttpServer()).post(`/v1/public/site-leads/${connection.id}`).set('Content-Type', 'application/json').set('Whinora-Signature', signWebhookBody([connection.secret], body)).send(body).expect(200);
    return asAdmin(async (client) => (await client.query<{ id: string }>(`SELECT id FROM pipeline.records WHERE external_ref = $1`, [`justdial:${result.body.enquiryId}`])).rows[0]!.id);
  };

  let crmBefore: string | null = null;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    brand = (await owner.post('/v1/brands').send({ name: `Lotus ROI ${unique()}`, defaultLanguage: 'en' }).expect(201)).body.id;
    const made = (await owner.post('/v1/site-leads/connections').send({ brandId: brand, site: 'justdial', name: 'JustDial ROI', method: 'webhook' }).expect(201)).body;
    connection = { id: made.id, secret: made.secret };
    // A CRM linked by an earlier test file would own hand-offs (accept / won come from it): unlink it
    // for this file, put back afterwards (as lead-inbox.test.ts does).
    crmBefore = await asAdmin(async (client) => (await client.query(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID])).rows[0]?.status ?? null);
    if (crmBefore) await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    today = await asAdmin(async (client) => (await client.query<{ d: string }>(`SELECT (now() AT TIME ZONE time_zone)::date::text AS d FROM tenant.companies WHERE id = $1`, [LOTUS_ID])).rows[0]!.d);
    month = today.slice(0, 7);
  }, 60_000);

  afterAll(async () => {
    await asAdmin(async (client) => {
      const contacts = (await client.query<{ id: string }>(`SELECT id FROM contacts.contacts WHERE tenant_id = $1 AND $2::uuid = ANY(brand_ids)`, [LOTUS_ID, brand])).rows.map((row) => row.id);
      await client.query('DELETE FROM leads.source_costs WHERE brand_id = $1', [brand]);
      await client.query('DELETE FROM leads.site_lead_log WHERE connection_id = $1', [connection.id]);
      await client.query('DELETE FROM pipeline.records WHERE brand_id = $1 OR contact_id = ANY($2::uuid[])', [brand, contacts]);
      await client.query('DELETE FROM leads.site_connections WHERE id = $1', [connection.id]);
      await client.query('DELETE FROM scoring.history WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query('DELETE FROM scoring.scores WHERE contact_id = ANY($1::uuid[])', [contacts]);
      await client.query(`UPDATE contacts.contacts SET status = 'archived' WHERE id = ANY($1::uuid[])`, [contacts]);
      await client.query(`UPDATE tenant.brands SET status = 'archived' WHERE id = $1`, [brand]);
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID, crmBefore]);
    });
    await app.close();
  }, 60_000);

  it('a won deal takes its amount on "Won" (checked to the currency\'s decimals) and can be corrected later', async () => {
    leads.push(await deliver({ enquiryId: `JD-${unique()}`, name: '=Won Person', phone: phone(), listing: 'Sofa' }));
    leads.push(await deliver({ enquiryId: `JD-${unique()}`, name: 'Mql Person', phone: phone(), listing: 'Table' }));
    leads.push(await deliver({ enquiryId: `JD-${unique()}`, name: 'New Person', phone: phone(), listing: 'Bed' }));
    const [won, mql] = leads as [string, string];
    await owner.post(`/v1/leads/${won}/move`).send({ action: 'hand_off' }).expect(200);
    await owner.post(`/v1/leads/${won}/move`).send({ action: 'accept' }).expect(200);
    await owner.post(`/v1/leads/${won}/move`).send({ action: 'won', amount: '1.234', currency: 'INR' }).expect(400);
    const lead = (await owner.post(`/v1/leads/${won}/move`).send({ action: 'won', amount: '40000', currency: 'INR' }).expect(200)).body;
    expect(lead).toMatchObject({ column: 'won', won: { amount: '40000', currency: 'INR' }, companyCurrency: 'INR' });
    await viewer.post(`/v1/leads/${won}/won-amount`).send({ amount: '1', currency: 'INR' }).expect(403);
    await owner.post(`/v1/leads/${mql}/won-amount`).send({ amount: '1', currency: 'INR' }).expect(409);
    expect((await owner.post(`/v1/leads/${won}/won-amount`).send({ amount: '50,000.50', currency: 'inr' }).expect(200)).body.won).toEqual({ amount: '50000.5', currency: 'INR' });
    await owner.post(`/v1/leads/${mql}/move`).send({ action: 'mark_mql' }).expect(200);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM audit.entries WHERE record_type = 'pipeline_record' AND record_id = $1 AND after ? 'wonAmount'`, [won])).rows[0].n);
    expect(audit).toBe(2);
  });

  it('costs per source and month: budget:edit only, checked, audited; removed ones are kept but left out', async () => {
    await viewer.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'site_justdial', month, amount: '15000', currency: 'INR' }).expect(403);
    await marketer.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'site_justdial', month, amount: '15000', currency: 'INR' }).expect(403);
    const bad = (await manager.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'nowhere', month: '2026-13', amount: '-5', currency: 'XYZ' }).expect(400)).body;
    expect(bad.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['amount', 'currency', 'month', 'source']);
    const inr = (await manager.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'site_justdial', month, amount: '12000', currency: 'INR', note: 'JustDial listing' }).expect(201)).body;
    costs.push(inr.id);
    expect(inr).toMatchObject({ source: 'site_justdial', month, amount: '12000.00', currency: 'INR' });
    expect((await manager.put(`/v1/lead-roi/costs/${inr.id}`).send({ amount: '15000' }).expect(200)).body.amount).toBe('15000.00');
    costs.push((await owner.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'site_justdial', month, amount: '100', currency: 'AED' }).expect(201)).body.id);
    const gone = (await owner.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'site_justdial', month, amount: '999', currency: 'INR' }).expect(201)).body.id;
    expect((await owner.put(`/v1/lead-roi/costs/${gone}`).send({ removed: true }).expect(200)).body).toEqual({ id: gone, removed: true });
    await owner.put(`/v1/lead-roi/costs/${gone}`).send({ amount: '1' }).expect(404);
    const listed = (await viewer.get('/v1/lead-roi/costs').query({ brandId: brand }).expect(200)).body;
    expect(listed.items.map((item: { id: string }) => item.id).sort()).toEqual([...costs].sort());
    expect(listed.canEdit).toBe(false);
    const audit = await asAdmin(async (client) => (await client.query(`SELECT action FROM audit.entries WHERE record_type = 'lead_source_cost' AND record_id = ANY($1::text[]) ORDER BY seq`, [[...costs, gone]])).rows.map((row) => row.action));
    expect(audit).toEqual(['create', 'update', 'create', 'create', 'delete']);
  });

  it('the report by source: counts, cost per lead / MQL / SQL / won, revenue and ROI, one table per currency', async () => {
    const report = (await viewer.get('/v1/lead-roi').query({ brandId: brand, from: today, to: today }).expect(200)).body;
    expect(report).toMatchObject({ by: 'source', from: today, to: today, revenueSource: report.financeConnected ? 'finance' : 'mkt', companyCurrency: 'INR' });
    expect(report.tables.map((table: { currency: string }) => table.currency)).toEqual(['INR', 'AED']);
    const inr = report.tables[0].rows.find((row: { key: string }) => row.key === 'site_justdial');
    expect(inr).toMatchObject({ leads: 3, mqls: 2, sqls: 1, won: 1, sqlRate: '33.3', cost: '15000.00', costPerLead: '5000.00', costPerMql: '7500.00', costPerSql: '15000.00', costPerWon: '15000.00' });
    // M10 fix round 1 (CW-10): ROI is rounded half up (233.336… → 233.34), as WD-87 says.
    if (!report.financeConnected) expect(inr).toMatchObject({ revenue: '50000.50', roi: '233.34' });
    const aed = report.tables[1].rows.find((row: { key: string }) => row.key === 'site_justdial');
    // CW-4: the INR deal is not counted in the AED table; leads have no currency and are in both.
    expect(aed).toMatchObject({ leads: 3, won: 0, cost: '100.00', revenue: '0.00', costPerLead: '33.33', costPerWon: null, roi: null });
    expect(report.tables[1].total.won).toBe(0);
    expect(report.countsAllCurrencies).toBe(true);
    // Revenue comes from WHIN-Finance when another test left the Finance link connected (as the table row above).
    expect(report.tables[0].chart.items[0]).toMatchObject({ key: 'site_justdial', costLevel: expect.any(String), ...(report.financeConnected ? {} : { revenueLevel: '100.00' }) });

    const byCampaign = (await owner.get('/v1/lead-roi').query({ brandId: brand, from: today, to: today, by: 'campaign' }).expect(200)).body;
    expect(byCampaign.tables[0].rows[0]).toMatchObject({ key: '_none', leads: 3, cost: '15000.00' });
    // A range before anything happened: nothing.
    const empty = (await owner.get('/v1/lead-roi').query({ brandId: brand, from: '2020-01-01', to: '2020-01-31' }).expect(200)).body;
    expect(empty.tables).toHaveLength(1);
    expect(empty.tables[0].rows).toEqual([]);
    await owner.get('/v1/lead-roi').query({ from: '2026-02-30' }).expect(400);
    await owner.get('/v1/lead-roi').query({ from: today, to: '2020-01-01' }).expect(400);
  });

  it('CSV: formula-safe, the won person masked for Viewer, audited', async () => {
    const full = await owner.get('/v1/lead-roi/export.csv').query({ brandId: brand, from: today, to: today }).expect(200);
    expect(full.headers['content-type']).toContain('text/csv');
    expect(full.text).toContain('site_justdial,,INR,3,2,1,1,33.3,15000.00');
    expect(full.text).toContain("'=Won Person");
    const masked = await viewer.get('/v1/lead-roi/export.csv').query({ brandId: brand, from: today, to: today }).expect(200);
    expect(masked.text).not.toContain('Won Person');
    expect(masked.text).toContain('•••');
    const audit = await asAdmin(async (client) => (await client.query(`SELECT after FROM audit.entries WHERE record_type = 'lead_roi' AND action = 'export' ORDER BY seq DESC LIMIT 2`)).rows.map((row) => row.after.masked));
    expect(audit).toEqual([true, false]);
  });

  it('Agency and other companies cannot report on or cost a brand that is not theirs', async () => {
    await agency.get('/v1/lead-roi').query({ brandId: brand }).expect(400);
    await desert.get('/v1/lead-roi').query({ brandId: brand }).expect(400);
    await desert.post('/v1/lead-roi/costs').send({ brandId: brand, source: 'site_justdial', month, amount: '1', currency: 'INR' }).expect(400);
    await desert.put(`/v1/lead-roi/costs/${costs[0]}`).send({ amount: '1' }).expect(404);
    const own = (await desert.get('/v1/lead-roi').expect(200)).body;
    expect(own.companyCurrency).toBe('AED');
    expect(JSON.stringify(own)).not.toContain(brand);
  });
});
