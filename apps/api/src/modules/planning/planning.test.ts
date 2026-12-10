// M03-01, M03-02: plans, goals and budget split — rules, approval through the Inbox, lock and
// change requests, exact reconciliation (INR and AED), history, progress sources, hierarchy,
// permissions, brand scope and company isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { GoalProgressService } from './goal-progress.js';
import { defaultPeriod, fiscalYearOf, groupAmount, percentOf, periodFits, quarterOf, quartersOf, reconcile } from './plan-rules.js';

const unique = () => Math.random().toString(36).slice(2, 8);

describe('Plan rules (M03-01, M03-02)', () => {
  it('fiscal years and quarters follow the company’s fiscal year start', () => {
    expect(fiscalYearOf('2026-12-02', 4)).toMatchObject({ startsOn: '2026-04-01', endsOn: '2027-03-31' });
    expect(fiscalYearOf('2027-02-10', 4)).toMatchObject({ startsOn: '2026-04-01' });
    expect(quarterOf('2026-12-02', 4)).toMatchObject({ label: 'Q3', startsOn: '2026-10-01', endsOn: '2026-12-31' });
    expect(quarterOf('2027-02-01', 1)).toMatchObject({ label: 'Q1', startsOn: '2027-01-01', endsOn: '2027-03-31' });
    expect(quartersOf({ startsOn: '2026-04-01', endsOn: '2027-03-31' }, 4).map((q) => q.label)).toEqual(['Q1', 'Q2', 'Q3', 'Q4']);
    expect(defaultPeriod('quarter', '2026-12-02', 1)).toEqual({ startsOn: '2026-10-01', endsOn: '2026-12-31' });
    expect(periodFits('year', { startsOn: '2026-01-01', endsOn: '2026-12-31' }, 4)).toBe(false);
    expect(periodFits('quarter', { startsOn: '2027-01-01', endsOn: '2027-03-31' }, 1)).toBe(true);
  });

  it('reconciles exactly, never with floats', () => {
    expect(reconcile('60000', [{ amount: '20000.33' }, { amount: '19999.67' }, { amount: '20000' }])).toEqual({ allocated: '60000', remaining: '0', reconciled: true });
    expect(reconcile('0.3', [{ amount: '0.1' }, { amount: '0.2' }]).reconciled).toBe(true);
    expect(reconcile('1200000', [{ amount: '1200000.01' }])).toEqual({ allocated: '1200000.01', remaining: '-0.01', reconciled: false });
    expect(groupAmount('1200000', 'lakh')).toBe('12,00,000');
    expect(groupAmount('60000.5', 'international')).toBe('60,000.50');
    expect(percentOf('150', '300')).toBe(50);
  });
});

describe('Marketing plans over the API (M03-01, M03-02)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;

  const lotusPlan = (body: Record<string, unknown> = {}) => ({
    name: `FY plan ${unique()}`,
    periodType: 'year',
    startsOn: '2026-04-01',
    endsOn: '2027-03-31',
    total: '1200000',
    goals: [
      { metric: 'leads', target: 300, targetDate: '2027-03-31' },
      { metric: 'revenue', target: '2500000' },
      { metric: 'roi', target: '150' },
    ],
    lines: [
      { period: 'Q3', campaignName: 'Diwali', channel: 'email', amount: '400000.50' },
      { period: 'Q4', campaignName: 'Republic Day', channel: 'ads', amount: '799999.50' },
    ],
    ...body,
  });

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desertOwner = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
  });
  afterAll(async () => app?.close());

  it('defaults come from the company: fiscal year, currency and the pack’s tax label', async () => {
    const lotus = (await manager.get('/v1/plans/defaults?periodType=year').expect(200)).body;
    expect(lotus).toMatchObject({ currency: 'INR', taxLabel: 'GST', fiscalYearStartMonth: 4 });
    expect(lotus.startsOn.slice(5)).toBe('04-01');
    const desert = (await desertOwner.get('/v1/plans/defaults?periodType=quarter').expect(200)).body;
    expect(desert).toMatchObject({ currency: 'AED', taxLabel: 'VAT' });
    expect(desert.quarters).toHaveLength(1);
  });

  it('create checks period, goals and lines; the plan is in the company currency', async () => {
    const bad = await manager
      .post('/v1/plans')
      .send(lotusPlan({ startsOn: '2026-01-01', endsOn: '2026-12-31', total: '10.123', goals: [{ metric: 'leads', target: '1.5' }, { metric: 'custom', target: '3' }], lines: [{ period: 'Q9', campaignName: '', channel: 'tv', amount: '-1' }] }))
      .expect(400);
    const fields = bad.body.error.fields.map((f: { field: string }) => f.field);
    expect(fields).toEqual(expect.arrayContaining(['endsOn', 'total', 'goals.0.target', 'goals.1.label', 'lines.0.period', 'lines.0.campaignName', 'lines.0.channel', 'lines.0.amount']));
    const plan = (await manager.post('/v1/plans').send(lotusPlan()).expect(201)).body;
    expect(plan).toMatchObject({ status: 'draft', currency: 'INR', taxLabel: 'GST', editing: 'current' });
    expect(plan.version).toMatchObject({ total: '1200000', allocated: '1200000', remaining: '0', reconciled: true });
    expect(plan.version.goals.map((g: { metric: string }) => g.metric)).toEqual(['leads', 'revenue', 'roi']);
    expect(plan.version.goals[1].targetDate).toBe('2027-03-31');
  });

  it('progress: each metric from live data, with its source', async () => {
    const plan = (await manager.post('/v1/plans').send(lotusPlan({ goals: [{ metric: 'leads', target: 1000 }, { metric: 'revenue', target: '100' }, { metric: 'won_deals', target: 10 }, { metric: 'sqls', target: 5 }, { metric: 'roi', target: '10' }, { metric: 'custom', label: 'Store visits', target: '50' }] })).expect(201)).body;
    const bySource = Object.fromEntries(plan.progress.map((p: { source: string; goalId: string }, i: number) => [plan.version.goals[i].metric, p]));
    expect(bySource.leads.source).toBe('mkt_contacts');
    expect(String(bySource.leads.value)).toMatch(/^\d+(\.\d+)?$/); // QA-19: a number, never NaN or negative
    expect(bySource.revenue.source).toBe('mkt_purchases');
    expect(bySource.won_deals.source).toBe('mkt_purchases');
    expect(bySource.sqls).toMatchObject({ value: null, source: 'lead_stages_later' });
    // M03-04: ROI now uses the company's spend source (the seeded built-in spend), with revenue's source.
    expect(bySource.roi.source).toBe('mkt_purchases');
    expect(bySource.custom).toMatchObject({ value: null, source: 'no_live_source' });
    // A purchase recorded now raises revenue by exactly its amount.
    const contact = (await owner.post('/v1/contacts').send({ firstName: 'Plan', lastName: unique(), email: `p.${unique()}@example.in` }).expect(201)).body;
    const revenueBefore = bySource.revenue.value;
    await owner.post(`/v1/contacts/${contact.id}/events`).send({ type: 'purchase', amount: { amount: '10.10', currency: 'INR' } }).expect(201);
    const after = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
    const revenue = after.progress[1].value;
    expect(Math.round((Number(revenue) - Number(revenueBefore)) * 100)).toBe(1010);
    // ROI with a spend source plugged in (M03-04 / Finance replace the built-in one).
    const progress = app.get(GoalProgressService);
    progress.useSpend({ spent: async () => '100' });
    progress.use('revenue', { measure: async () => ({ value: '250', source: 'mkt_purchases' }) });
    const roi = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body.progress[4];
    expect(roi).toMatchObject({ value: '150', percent: 1500, source: 'mkt_purchases' });
    progress.useSpend({ spent: async () => null });
    const { purchaseRevenue } = await import('./goal-progress.js');
    progress.use('revenue', purchaseRevenue);
  });

  it('submit needs goals and an exact split; approval through the Inbox locks the plan', async () => {
    const plan = (await manager.post('/v1/plans').send(lotusPlan({ lines: [{ period: 'Q3', campaignName: 'Diwali', channel: 'email', amount: '1199999.99' }] })).expect(201)).body;
    const refused = await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(400);
    expect(refused.body.error.code).toBe('plan_budget_not_reconciled');
    expect(refused.body.error.details).toMatchObject({ remaining: '0.01', currency: 'INR' });
    await manager.patch(`/v1/plans/${plan.id}`).send({ lines: [{ period: 'Q3', campaignName: 'Diwali', channel: 'email', amount: '1199999.99' }, { period: 'Q4', campaignName: 'Rounding', channel: 'other', amount: '0.01' }] }).expect(200);
    const submitted = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    expect(submitted.status).toBe('awaiting_approval');
    await manager.patch(`/v1/plans/${plan.id}`).send({ total: '1' }).expect(409);
    const requestId = submitted.version.inboxRequestId;
    const inboxItem = (await owner.get(`/v1/inbox/${requestId}`).expect(200)).body;
    expect(inboxItem.type).toBe('plan.approval');
    expect(JSON.stringify(inboxItem)).toContain('12,00,000');
    // Own plan: refused. A manager's limit (INR 1,00,000) is too low for INR 12,00,000.
    expect((await manager.post(`/v1/inbox/${requestId}/approve`).send({}).expect(403)).body.error.code).toBe('own_request');
    const own = (await owner.post('/v1/plans').send(lotusPlan()).expect(201)).body;
    const ownSubmitted = (await owner.post(`/v1/plans/${own.id}/submit`).send({}).expect(200)).body;
    expect((await owner.post(`/v1/inbox/${ownSubmitted.version.inboxRequestId}/approve`).send({}).expect(403)).body.error.code).toBe('own_request');
    expect((await manager.post(`/v1/inbox/${ownSubmitted.version.inboxRequestId}/approve`).send({}).expect(403)).body.error.code).toBe('approval_over_limit');
    // The owner approves the manager's plan: Approved and locked.
    await owner.post(`/v1/inbox/${requestId}/approve`).send({}).expect(200);
    const approved = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
    expect(approved).toMatchObject({ status: 'approved', locked: true, editing: null });
    expect(approved.can).toMatchObject({ edit: false, requestChange: true });
    expect((await manager.patch(`/v1/plans/${plan.id}`).send({ total: '1' }).expect(409)).body.error.code).toBe('plan_locked');
  });

  it('a change request needs approval; approving replaces the lines, rejecting keeps the approved version', async () => {
    const plan = (await manager.post('/v1/plans').send(lotusPlan()).expect(201)).body;
    const submitted = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    await owner.post(`/v1/inbox/${submitted.version.inboxRequestId}/approve`).send({}).expect(200);
    // Change 1: rejected → approved version untouched.
    await manager.post(`/v1/plans/${plan.id}/change-request`).send({ reason: 'More for ads' }).expect(200);
    await manager.post(`/v1/plans/${plan.id}/change-request`).send({}).expect(409);
    await manager.patch(`/v1/plans/${plan.id}`).send({ total: '1300000', lines: [{ period: 'Q4', campaignName: 'Big push', channel: 'ads', amount: '1300000' }] }).expect(200);
    const change = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    expect(change.status).toBe('approved');
    expect(change.pending).toMatchObject({ number: 2, status: 'awaiting_approval', total: '1300000' });
    await owner.post(`/v1/inbox/${change.pending.inboxRequestId}/reject`).send({ comment: 'Not now' }).expect(200);
    let now = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
    expect(now.pending).toBeNull();
    expect(now.version).toMatchObject({ number: 1, total: '1200000' });
    expect(now.version.lines).toHaveLength(2);
    // Change 2: sent back → editable again → resubmitted → approved → replaces lines.
    await manager.post(`/v1/plans/${plan.id}/change-request`).send({}).expect(200);
    await manager.patch(`/v1/plans/${plan.id}`).send({ lines: [{ period: 'Q3', campaignName: 'Diwali', channel: 'whatsapp', amount: '600000' }, { period: 'Q4', campaignName: 'Spring', channel: 'social', amount: '600000' }] }).expect(200);
    const second = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    await owner.post(`/v1/inbox/${second.pending.inboxRequestId}/send-back`).send({ comment: 'Name the spring campaign' }).expect(200);
    now = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
    expect(now).toMatchObject({ editing: 'pending', version: { number: 1 } });
    // The person who asked sees who sent it back, when, and the note, on the plan itself.
    expect(now.pending.returned).toEqual({ event: 'sent_back', by: expect.any(String), at: expect.any(String), comment: 'Name the spring campaign' });
    const third = (await manager.post(`/v1/plans/${plan.id}/submit`).send({}).expect(200)).body;
    expect(third.pending.returned).toBeNull();
    // The sent-back request is outdated: submitted again in the Inbox, approving it is refused.
    await manager.post(`/v1/inbox/${second.pending.inboxRequestId}/resubmit`).send({}).expect(200);
    expect((await owner.post(`/v1/inbox/${second.pending.inboxRequestId}/approve`).send({}).expect(409)).body.error.code).toBe('plan_request_outdated');
    await owner.post(`/v1/inbox/${third.pending.inboxRequestId}/approve`).send({}).expect(200);
    now = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
    expect(now).toMatchObject({ status: 'approved', pending: null, version: { number: 3 } });
    expect(now.version.lines.map((l: { channel: string }) => l.channel)).toEqual(['whatsapp', 'social']);
    // History: every change, before and after, who and when.
    const history = (await viewer.get(`/v1/plans/${plan.id}/history`).expect(200)).body.items;
    const events = history.map((h: { event: string }) => h.event);
    expect(events).toEqual(expect.arrayContaining(['created', 'submitted', 'approved', 'change_requested', 'updated', 'rejected', 'sent_back']));
    expect(history.find((h: { event: string }) => h.event === 'sent_back')).toMatchObject({ comment: 'Name the spring campaign' });
    const replaced = history.find((h: { event: string; version: number }) => h.event === 'approved' && h.version === 3);
    expect(replaced.before.lines).toHaveLength(2);
    expect(replaced.before.lines[0].channel).toBe('email');
    expect(replaced.after.lines[0].channel).toBe('whatsapp');
    expect(replaced.actor.name).toBe('Priya Sharma');
    // History is append-only in the database.
    await expect(asAdmin((admin) => admin.query('UPDATE planning.history SET event = $1 WHERE plan_id = $2', ['x', plan.id]))).rejects.toThrow(/append-only/);
    // Audit log has the plan's entries.
    const audit = await asAdmin(async (admin) => (await admin.query(`SELECT action FROM audit.entries WHERE record_type = 'plan' AND record_id = $1`, [plan.id])).rows.map((row) => row.action));
    expect(audit).toEqual(expect.arrayContaining(['create', 'submit', 'approve', 'request_change', 'update']));
  });

  it('AED: exact sums and approval within limits; Desert Bloom sample is a draft with AED 15,000 left', async () => {
    const plans = (await desertOwner.get('/v1/plans').expect(200)).body.items;
    const sample = plans.find((plan: { sample: boolean }) => plan.sample);
    expect(sample).toMatchObject({ currency: 'AED', status: 'draft', total: '60000', allocated: '45000' });
    const detail = (await desertOwner.get(`/v1/plans/${sample.id}`).expect(200)).body;
    expect(detail.version.remaining).toBe('15000');
    const aed = (
      await desertOwner
        .post('/v1/plans')
        .send({ name: `Q1 ${unique()}`, periodType: 'quarter', startsOn: '2027-01-01', endsOn: '2027-03-31', total: '60000', taxNote: 'excl. VAT 5 %', goals: [{ metric: 'leads', target: 300 }], lines: [{ period: 'Q1', campaignName: 'Showroom', channel: 'ads', amount: '30000.25' }, { period: 'Q1', campaignName: 'Showroom', channel: 'events', amount: '29999.75' }] })
        .expect(201)
    ).body;
    expect(aed).toMatchObject({ currency: 'AED', version: { reconciled: true, taxNote: 'excl. VAT 5 %' } });
  });

  it('hierarchy: company → brand → plan → goals → budget quarters → lines → campaign slots', async () => {
    const brands = (await owner.get('/v1/brands').expect(200)).body.items;
    const home = brands.find((brand: { name: string }) => brand.name === 'Lotus Home');
    const plan = (await manager.post('/v1/plans').send(lotusPlan({ brandId: home.id })).expect(201)).body;
    const tree = (await viewer.get(`/v1/plans/${plan.id}/hierarchy`).expect(200)).body;
    expect(tree.company).toMatchObject({ name: 'Lotus Retail', currency: 'INR' });
    expect(tree.brand).toMatchObject({ name: 'Lotus Home' });
    expect(tree.goals).toHaveLength(3);
    expect(tree.goals[0].progress.source).toBe('mkt_contacts');
    expect(tree.budget.quarters.map((q: { label: string; amount: string }) => [q.label, q.amount])).toEqual([
      ['Q1', '0'],
      ['Q2', '0'],
      ['Q3', '400000.5'],
      ['Q4', '799999.5'],
    ]);
    expect(tree.budget.quarters[2].lines[0]).toMatchObject({ campaignName: 'Diwali', campaignId: null, campaign: null });
  });

  it('permissions per role, agency, and company isolation', async () => {
    const plan = (await manager.post('/v1/plans').send(lotusPlan()).expect(201)).body;
    // Marketer and Viewer: read only.
    await marketer.get(`/v1/plans/${plan.id}`).expect(200);
    await marketer.post('/v1/plans').send(lotusPlan()).expect(403);
    await viewer.patch(`/v1/plans/${plan.id}`).send({ name: 'x' }).expect(403);
    await viewer.post(`/v1/plans/${plan.id}/submit`).send({}).expect(403);
    // Agency members have no plan permissions.
    await agency.get('/v1/plans').expect(403);
    await agency.get(`/v1/plans/${plan.id}`).expect(403);
    // Another company: not found, not listed.
    await desertOwner.get(`/v1/plans/${plan.id}`).expect(404);
    await desertOwner.patch(`/v1/plans/${plan.id}`).send({ name: 'x' }).expect(404);
    expect((await desertOwner.get('/v1/plans').expect(200)).body.items.map((item: { id: string }) => item.id)).not.toContain(plan.id);
    // Another company's brand cannot be used.
    const desertBrands = (await desertOwner.get('/v1/brands').expect(200)).body.items;
    await manager.post('/v1/plans').send(lotusPlan({ brandId: desertBrands[0].id })).expect(400);
    // Close and archive.
    await manager.post(`/v1/plans/${plan.id}/status`).send({ status: 'closed' }).expect(409);
    await manager.post(`/v1/plans/${plan.id}/status`).send({ status: 'archived' }).expect(200);
    await manager.patch(`/v1/plans/${plan.id}`).send({ name: 'x' }).expect(409);
  });
});
