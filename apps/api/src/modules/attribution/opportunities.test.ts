// M28-04 through the API: opportunities added by hand from a lead (brand, person and account filled
// in), the funnel's opportunity stage, the B2B pipeline by account and by campaign (sourced and
// influenced), deals from WHIN-CRM's practice link (created, then updated by a later stage change,
// and read-only here), permissions, brand limits and audit.
import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AttributionFixture } from '../../../test/attribution-fixture.js';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';

describe('M28-04 opportunities and the B2B pipeline', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  const fixture = new AttributionFixture();
  const tag = Math.random().toString(36).slice(2, 8);
  let brand: string;
  let account: string;
  let sourcing: string;
  let nurture: string;
  let buyer: string;
  let colleague: string;
  let lead: string;
  let crmLead: string;
  let crmBefore: string | null = null;
  const dealId = `deal-m28-${tag}`;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await fixture.start();
    brand = await fixture.brand(`M28 B2B ${tag}`);
    await asAdmin(async (client) => {
      crmBefore = (await client.query(`SELECT status FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID])).rows[0]?.status ?? null;
      sourcing = await fixture.campaign(client, brand, `M28 webinar ${tag}`);
      nurture = await fixture.campaign(client, brand, `M28 nurture ${tag}`);
      buyer = await fixture.person(client, brand, { name: 'Meera Iyer' });
      colleague = await fixture.person(client, brand, { name: 'Kabir Shah' });
      account = (await client.query<{ id: string }>(`INSERT INTO cdp.accounts (tenant_id, name, domain, created_by_name) VALUES ($1, $2, $3, 'test') RETURNING id`, [LOTUS_ID, `Acme ${tag}`, `acme-${tag}.example`])).rows[0]!.id;
      for (const person of [buyer, colleague]) await client.query(`INSERT INTO cdp.account_members (tenant_id, account_id, contact_id, linked_via) VALUES ($1, $2, $3, 'hand')`, [LOTUS_ID, account, person]);
      lead = await fixture.lead(client, brand, { contact: buyer, stage: 'sql', campaign: sourcing, mql: fixture.ago(20), sql: fixture.ago(15), created: fixture.ago(25) });
      crmLead = await fixture.lead(client, brand, { contact: colleague, stage: 'sql', created: fixture.ago(12), sql: fixture.ago(11) });
      // The colleague read a nurture page 10 days before the opportunity opened.
      await fixture.pageView(client, brand, colleague, fixture.ago(15), { utm_medium: 'email' }, nurture);
    });
  }, 60_000);

  afterAll(async () => {
    await fixture.cleanUp(async (client) => {
      await client.query(`DELETE FROM attribution.opportunities WHERE tenant_id = $1 AND (brand_id = $2 OR external_id LIKE 'deal-%')`, [LOTUS_ID, brand]);
      await client.query(`DELETE FROM attribution.crm_cursor WHERE tenant_id = $1`, [LOTUS_ID]);
      await client.query(`DELETE FROM integrations.mock_records WHERE tenant_id = $1 AND system = 'crm' AND kind = 'deal_stage_change' AND external_id LIKE $2`, [LOTUS_ID, `dsc-m28-${tag}-%`]);
      await client.query(`DELETE FROM cdp.account_members WHERE account_id = $1`, [account]);
      await client.query(`DELETE FROM cdp.accounts WHERE id = $1`, [account]);
      if (crmBefore) await client.query(`UPDATE integrations.connections SET status = $2 WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID, crmBefore]);
      else {
        await client.query(`DELETE FROM integrations.inbox_events WHERE connection_id IN (SELECT id FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm')`, [LOTUS_ID]);
        await client.query(`DELETE FROM integrations.connections WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]);
      }
    });
    await app?.close();
  });

  let opportunity: { id: string };

  it('adds an opportunity from a lead: brand, person and account come with it; audited', async () => {
    await viewer.post('/v1/attribution/opportunities').send({ name: 'Acme rollout', leadId: lead, amount: 500000 }).expect(403);
    const bad = await owner.post('/v1/attribution/opportunities').send({ name: '', leadId: 'nope', amount: -1, outcome: 'maybe' }).expect(400);
    expect(bad.body.error.fields.map((item: { field: string }) => item.field).sort()).toEqual(['amount', 'leadId', 'name', 'outcome']);
    opportunity = (await owner.post('/v1/attribution/opportunities').send({ name: 'Acme rollout', leadId: lead, amount: 500000, stage: 'proposal', openedAt: fixture.ago(5).toISOString() }).expect(201)).body;
    expect(opportunity).toMatchObject({ name: 'Acme rollout', outcome: 'open', stage: 'proposal', amount: '500000.00', currency: 'INR', origin: 'hand', brandId: brand, leadId: lead, contactId: buyer, contactName: 'Meera Iyer', accountId: account, accountName: `Acme ${tag}`, closedAt: null });
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'opportunity' AND record_id = $2`, [LOTUS_ID, opportunity.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create']);
    // Agency people do not see this brand's opportunities.
    const seen = (await agency.get('/v1/attribution/opportunities').expect(200)).body.items.map((item: { id: string }) => item.id);
    expect(seen).not.toContain(opportunity.id);
    await agency.patch(`/v1/attribution/opportunities/${opportunity.id}`).send({ outcome: 'won' }).expect(404);
  });

  it('puts an opportunity stage in the funnel, between SQL and won', async () => {
    const funnel = (await owner.get(`/v1/analytics/funnel?brandId=${brand}&from=${fixture.day(60)}&to=${fixture.day(0)}`).expect(200)).body;
    const keys = funnel.stages.map((stage: { key: string }) => stage.key);
    expect(keys.slice(keys.indexOf('sqls'), keys.indexOf('sqls') + 3)).toEqual(['sqls', 'opportunities', 'won']);
    expect(funnel.stages.find((stage: { key: string }) => stage.key === 'opportunities')).toMatchObject({ count: 1, rate: '50.0' });
  });

  it('reports the pipeline by account and by campaign, sourced and influenced', async () => {
    const report = (await viewer.get(`/v1/attribution/pipeline?from=${fixture.day(60)}&to=${fixture.day(0)}`).expect(200)).body;
    expect(report).toMatchObject({ currency: 'INR', moneyVisible: true, influenceDays: 90 });
    const acme = report.accounts.find((item: { accountId: string | null }) => item.accountId === account);
    expect(acme).toMatchObject({ accountName: `Acme ${tag}`, count: 1, open: 1, openAmount: '500000.00', wonAmount: '0.00' });
    const webinar = report.campaigns.find((item: { campaignId: string }) => item.campaignId === sourcing);
    expect(webinar).toMatchObject({ campaignName: `M28 webinar ${tag}`, sourced: { count: 1 }, influenced: { count: 1 } });
    // Nurture never made the lead, but a person of the account touched it before the opportunity opened.
    const touched = report.campaigns.find((item: { campaignId: string }) => item.campaignId === nurture);
    expect(touched).toMatchObject({ sourced: { count: 0 }, influenced: { count: 1, openAmount: '500000.00' } });
    await owner.get('/v1/attribution/pipeline?from=2026-13-01').expect(400);
  });

  it('closes an opportunity as won; the Viewer reads; delete is audited', async () => {
    const won = (await owner.patch(`/v1/attribution/opportunities/${opportunity.id}`).send({ outcome: 'won', amount: '520000' }).expect(200)).body;
    expect(won).toMatchObject({ outcome: 'won', amount: '520000.00' });
    expect(won.closedAt).not.toBeNull();
    const listed = (await viewer.get(`/v1/attribution/opportunities?outcome=won`).expect(200)).body;
    expect(listed.canEdit).toBe(false);
    expect(listed.items.map((item: { id: string }) => item.id)).toContain(opportunity.id);
    // The Viewer has no contacts:view: who the deal is with stays hidden (person and lead title).
    const seenByViewer = listed.items.find((item: { id: string }) => item.id === opportunity.id);
    expect(seenByViewer).toMatchObject({ contactId: buyer, contactName: null, leadId: lead, leadTitle: null, accountName: `Acme ${tag}` });
    expect(JSON.stringify(listed)).not.toContain('Meera');
    const seenByOwner = (await owner.get(`/v1/attribution/opportunities?outcome=won`).expect(200)).body.items.find((item: { id: string }) => item.id === opportunity.id);
    expect(seenByOwner.contactName).toBe('Meera Iyer');
    expect(seenByOwner.leadTitle).not.toBeNull();
    const report = (await owner.get(`/v1/attribution/pipeline?from=${fixture.day(60)}&to=${fixture.day(0)}`).expect(200)).body;
    expect(report.accounts.find((item: { accountId: string | null }) => item.accountId === account)).toMatchObject({ won: 1, wonAmount: '520000.00', winRate: '100.0' });
    const extra = (await owner.post('/v1/attribution/opportunities').send({ name: 'Spare', leadId: lead }).expect(201)).body;
    await viewer.delete(`/v1/attribution/opportunities/${extra.id}`).expect(403);
    await owner.delete(`/v1/attribution/opportunities/${extra.id}`).expect(204);
    await owner.delete(`/v1/attribution/opportunities/${extra.id}`).expect(404);
    const audit = await asAdmin((client) => client.query(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'opportunity' AND record_id = $2 ORDER BY seq`, [LOTUS_ID, extra.id]));
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'delete']);
  });

  it('reads deals from the WHIN-CRM practice link and keeps each deal at its latest stage', async () => {
    await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'not_connected' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    const off = await owner.post('/v1/attribution/opportunities/sync').expect(409);
    expect(off.body.error.code).toBe('crm_not_connected');
    if (crmBefore) await asAdmin((client) => client.query(`UPDATE integrations.connections SET status = 'connected' WHERE tenant_id = $1 AND system = 'crm'`, [LOTUS_ID]));
    else {
      await owner.put('/v1/integrations/crm').send({ mode: 'mock', apiKey: 'crm-good-key-5678' }).expect(200);
      await owner.post('/v1/integrations/crm/test').expect(200);
    }
    const change = (n: number, toStage: string, outcome: string, amount: string, at: Date) => ({
      id: `dsc-m28-${tag}-${n}`,
      dealId,
      marketingLeadId: crmLead,
      contactId: `crm-${randomUUID()}`,
      fromStage: null,
      toStage,
      outcome,
      value: { amount, currency: 'INR' },
      changedAt: at.toISOString(),
    });
    const put = (data: ReturnType<typeof change>) =>
      asAdmin((client) => client.query(`INSERT INTO integrations.mock_records (tenant_id, system, kind, external_id, data) VALUES ($1, 'crm', 'deal_stage_change', $2, $3)`, [LOTUS_ID, data.id, JSON.stringify(data)]));
    await put(change(1, 'qualified', 'open', '90000.00', fixture.ago(8)));
    await agency.post('/v1/attribution/opportunities/sync').expect(403);
    const first = (await owner.post('/v1/attribution/opportunities/sync').expect(201)).body;
    expect(first.created).toBeGreaterThanOrEqual(1);
    const find = async () => ((await owner.get('/v1/attribution/opportunities').expect(200)).body.items as { id: string; origin: string; leadId: string; outcome: string; stage: string; amount: string; accountId: string }[]).find((item) => item.origin === 'crm' && item.leadId === crmLead);
    const made = await find();
    expect(made).toMatchObject({ outcome: 'open', stage: 'qualified', amount: '90000.00', accountId: account });

    // A later change of the same deal: only it is read, and the deal moves on.
    await put(change(2, 'won', 'won', '95000.00', fixture.ago(2)));
    const second = (await owner.post('/v1/attribution/opportunities/sync').expect(201)).body;
    expect(second).toMatchObject({ read: 1, created: 0, updated: 1 });
    expect(await find()).toMatchObject({ id: made!.id, outcome: 'won', stage: 'won', amount: '95000.00' });
    // WHIN-CRM owns it: only its account may change here; it cannot be deleted.
    const owned = await owner.patch(`/v1/attribution/opportunities/${made!.id}`).send({ amount: 1 }).expect(409);
    expect(owned.body.error.code).toBe('opportunity_from_crm');
    await owner.patch(`/v1/attribution/opportunities/${made!.id}`).send({ accountId: null }).expect(200);
    await owner.delete(`/v1/attribution/opportunities/${made!.id}`).expect(409);
    const audit = await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE tenant_id = $1 AND record_type = 'opportunity' AND record_label = 'WHIN-CRM' ORDER BY seq DESC LIMIT 1`, [LOTUS_ID]));
    expect(audit.rows[0]!.after).toMatchObject({ read: 1, updated: 1 });
  });
});
