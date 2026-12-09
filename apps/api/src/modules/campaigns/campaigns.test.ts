// M04-01, M04-04, M04-06: campaigns — wizard flow over the API, the status machine, approval
// rules (size, budget, always, the submitter's limits), own approval refused, re-approval on a
// change with the diff, approver recorded, slot link and slot remaining, the scheduler in the
// company's time zone, list filters, saved views, CSV export, bulk with per-row results,
// permissions, agency brand scope and company isolation.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_BLOOM_ID, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { approvalReasons, canMove, clearedStatus, DEFAULT_RULES, materialDiff, roiPercent } from './campaign-rules.js';
import { CampaignsService } from './campaigns.service.js';

const LOTUS_PLAN = '91a00000-0000-4000-8000-110000000000';
const DIWALI_WHATSAPP_SLOT = '91a00000-0000-4000-8000-410000000001';
const REPUBLIC_EMAIL_SLOT = '91a00000-0000-4000-8000-410000000003';
const RECENT_SIGNUPS = '5e900000-0000-4000-8000-100000000003';
const VIP_LIST = '5e900000-0000-4000-8000-100000000010';
const DIWALI = 'ca400000-0000-4000-8000-100000000001';
const REPUBLIC = 'ca400000-0000-4000-8000-100000000002';
const RAMADAN = 'ca400000-0000-4000-8000-200000000001';
const unique = () => Math.random().toString(36).slice(2, 7);

describe('Campaign rules (M04-01, M04-04)', () => {
  it('allows only the status machine’s moves', () => {
    expect(canMove('draft', 'awaiting_approval')).toBe(true);
    expect(canMove('awaiting_approval', 'running')).toBe(true);
    expect(canMove('running', 'paused')).toBe(true);
    expect(canMove('paused', 'running')).toBe(true);
    expect(canMove('draft', 'paused')).toBe(false);
    expect(canMove('completed', 'running')).toBe(false);
    expect(canMove('archived', 'draft')).toBe(false);
    expect(clearedStatus('2026-12-01', '2026-12-31', '2026-12-02')).toBe('running');
    expect(clearedStatus('2026-12-10', '2026-12-31', '2026-12-02')).toBe('scheduled');
  });

  it('needs approval by audience, budget, always, the submitter’s limit or over the slot (exact decimals)', () => {
    const base = { audience: 100, budget: '5000', currency: 'INR', slotRemaining: '10000' };
    const none = { maxAudience: null, maxSpend: null };
    expect(approvalReasons(base, { ...DEFAULT_RULES }, none)).toEqual([]);
    expect(approvalReasons({ ...base, audience: 5001 }, DEFAULT_RULES, none).map((r) => r.code)).toEqual(['campaign_audience_over_rule']);
    expect(approvalReasons({ ...base, budget: '100000.01', slotRemaining: null }, DEFAULT_RULES, none).map((r) => r.code)).toEqual(['campaign_budget_over_rule']);
    expect(approvalReasons(base, { ...DEFAULT_RULES, always: true }, none).map((r) => r.code)).toEqual(['campaign_rule_always']);
    expect(approvalReasons(base, DEFAULT_RULES, { maxAudience: 50, maxSpend: '4999.99' }).map((r) => r.code)).toEqual(['audience_over_limit', 'spend_over_limit']);
    expect(approvalReasons({ ...base, budget: '10000.0001' }, DEFAULT_RULES, none).map((r) => r.code)).toEqual(['campaign_over_slot']);
    expect(materialDiff({ budget: '1', channels: ['email'] }, { segmentIds: [], channels: ['email'], message: '', startsOn: null, endsOn: null, budget: '2' }).after).toMatchObject({ budget: '2' });
    expect(roiPercent('300', '100')).toBe('200');
  });
});

describe('Campaigns over the API (M04-01, M04-04, M04-06)', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desertOwner: request.Agent;

  const rules = (agent: request.Agent, body: Record<string, unknown>) => agent.put('/v1/campaigns/approval-rules').send(body);
  async function draft(agent: request.Agent, extra: Record<string, unknown> = {}) {
    const body = { name: `Campaign ${unique()}`, objective: 'sales', planId: LOTUS_PLAN, slotId: REPUBLIC_EMAIL_SLOT, segmentIds: [VIP_LIST], channels: ['email'], message: 'Brief', startsOn: '2027-01-20', endsOn: '2027-01-26', budget: '5000', ...extra };
    return (await agent.post('/v1/campaigns').send(body).expect(201)).body;
  }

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

  it('the wizard saves a Draft step by step, with the live audience and the slot’s remaining', async () => {
    const options = (await marketer.get('/v1/campaigns/options').expect(200)).body;
    const plan = options.plans.find((item: { id: string }) => item.id === LOTUS_PLAN);
    // Diwali WhatsApp slot: 2,00,000 budget, the Diwali offer takes 1,80,000.
    expect(plan.slots.find((slot: { slotId: string }) => slot.slotId === DIWALI_WHATSAPP_SLOT)).toMatchObject({ amount: '200000', used: '180000', remaining: '20000' });
    const goalId = plan.goals[0].id;
    // Step 1: goal.
    const created = (await marketer.post('/v1/campaigns').send({ name: 'Wizard test', objective: 'leads', planId: LOTUS_PLAN, goalId, slotId: REPUBLIC_EMAIL_SLOT }).expect(201)).body;
    expect(created).toMatchObject({ status: 'draft', planId: LOTUS_PLAN, slotId: REPUBLIC_EMAIL_SLOT, goal: { id: goalId } });
    // Step 2: audience (live count, left out for consent).
    const preview = (await marketer.post('/v1/campaigns/audience-preview').send({ segmentIds: [VIP_LIST, RECENT_SIGNUPS], channels: ['email', 'whatsapp'] }).expect(200)).body;
    expect(preview.total).toBeGreaterThanOrEqual(preview.reachable);
    expect(preview.leftOut).toBe(preview.total - preview.reachable);
    await marketer.patch(`/v1/campaigns/${created.id}`).send({ segmentIds: [VIP_LIST] }).expect(200);
    // Step 3: message. Step 4: schedule and budget.
    await marketer.patch(`/v1/campaigns/${created.id}`).send({ channels: ['email'], message: 'New year preview evening' }).expect(200);
    const done = (await marketer.patch(`/v1/campaigns/${created.id}`).send({ startsOn: '2027-01-20', endsOn: '2027-01-22', budget: '2500.50' }).expect(200)).body;
    expect(done).toMatchObject({ budget: '2500.5', channels: ['email'], segmentIds: [VIP_LIST], slot: { slotId: REPUBLIC_EMAIL_SLOT, amount: '100000' } });
    const bad = await marketer.patch(`/v1/campaigns/${created.id}`).send({ slotId: '91a00000-0000-4000-8000-490000000009', budget: '1.23456' }).expect(400);
    expect(bad.body.error.fields.map((f: { field: string }) => f.field).sort()).toEqual(['budget']);
    await marketer.patch(`/v1/campaigns/${created.id}`).send({ slotId: '91a00000-0000-4000-8000-490000000009' }).expect(400);
    const log = (await marketer.get(`/v1/campaigns/${created.id}/activity`).expect(200)).body.items;
    expect(log.map((item: { event: string }) => item.event)).toContain('created');
  });

  it('refuses illegal status moves and an incomplete Submit', async () => {
    const empty = (await marketer.post('/v1/campaigns').send({ name: `Empty ${unique()}`, objective: 'awareness' }).expect(201)).body;
    const refused = await marketer.post(`/v1/campaigns/${empty.id}/status`).send({ action: 'pause' }).expect(409);
    expect(refused.body.error.code).toBe('campaign_transition_refused');
    await marketer.post(`/v1/campaigns/${empty.id}/status`).send({ action: 'resume' }).expect(409);
    await marketer.post(`/v1/campaigns/${empty.id}/status`).send({ action: 'complete' }).expect(409);
    const missing = await marketer.post(`/v1/campaigns/${empty.id}/submit`).expect(400);
    expect(missing.body.error.fields.map((f: { field: string }) => f.field)).toEqual(expect.arrayContaining(['segmentIds', 'channels', 'message', 'startsOn', 'budget']));
    await owner.post(`/v1/campaigns/${DIWALI}/status`).send({ action: 'archive' }).expect(409);
    await marketer.post(`/v1/campaigns/${empty.id}/status`).send({ action: 'archive' }).expect(200);
    const archived = await marketer.patch(`/v1/campaigns/${empty.id}`).send({ name: 'x' }).expect(409);
    expect(archived.body.error.code).toBe('campaign_not_editable');
  });

  it('approval rules: only an Owner changes them; within the rules a campaign is scheduled straight away', async () => {
    await manager.put('/v1/campaigns/approval-rules').send({ always: false, maxAudience: null, maxBudget: '10000' }).expect(403);
    expect((await rules(owner, { always: false, maxAudience: null, maxBudget: '10000' }).expect(200)).body).toMatchObject({ always: false, maxAudience: null, maxBudget: '10000' });
    const small = await draft(manager, { budget: '5000' });
    const cleared = (await manager.post(`/v1/campaigns/${small.id}/submit`).expect(200)).body;
    expect(cleared.status).toBe('scheduled');
    expect(cleared.approval).toMatchObject({ mode: 'within_rules' });
  });

  it('budget over the rule, always, audience over the rule and the submitter’s limit each need approval', async () => {
    await rules(owner, { always: false, maxAudience: null, maxBudget: '10000' }).expect(200);
    const big = await draft(manager, { budget: '20000' });
    const waiting = (await manager.post(`/v1/campaigns/${big.id}/submit`).expect(200)).body;
    expect(waiting.status).toBe('awaiting_approval');
    const item = (await owner.get(`/v1/inbox/${waiting.inboxRequestId}`).expect(200)).body;
    expect(item.type).toBe('campaign.approval');
    expect(JSON.stringify(item)).toContain('campaign_budget_over_rule');
    expect(item.after).toMatchObject({ budget: 'INR 20,000', channels: 'email' });
    // QA-19: the counts are formatted whole numbers (lakh grouping), the slot's remaining money or ''.
    expect(item.after.audience).toMatch(/^\d{1,3}(,\d{2})*(,\d{3})?$|^\d+$/);
    expect(item.after.leftOut).toMatch(/^\d{1,3}(,\d{2})*(,\d{3})?$|^\d+$/);
    expect(typeof item.after.slotRemaining).toBe('string');
    expect(item.after.slotRemaining === '' || /^INR [\d,]+(\.\d{2})?$/.test(item.after.slotRemaining)).toBe(true);

    await rules(owner, { always: true, maxAudience: null, maxBudget: null }).expect(200);
    const always = await draft(manager, { budget: '1' });
    const a = (await manager.post(`/v1/campaigns/${always.id}/submit`).expect(200)).body;
    expect(a.status).toBe('awaiting_approval');

    await rules(owner, { always: false, maxAudience: 0, maxBudget: null }).expect(200);
    const preview = (await manager.post('/v1/campaigns/audience-preview').send({ segmentIds: [VIP_LIST], channels: ['email'] }).expect(200)).body;
    const sized = await draft(manager, { budget: '1' });
    const s = (await manager.post(`/v1/campaigns/${sized.id}/submit`).expect(200)).body;
    expect(s.status).toBe(preview.reachable > 0 ? 'awaiting_approval' : 'scheduled');

    // The marketer's own spend limit (INR 10,000) is stricter than the company rules.
    await rules(owner, { always: false, maxAudience: null, maxBudget: null }).expect(200);
    const over = await draft(marketer, { budget: '15000' });
    const o = (await marketer.post(`/v1/campaigns/${over.id}/submit`).expect(200)).body;
    expect(o.status).toBe('awaiting_approval');
    expect(JSON.stringify((await owner.get(`/v1/inbox/${o.inboxRequestId}`).expect(200)).body)).toContain('spend_over_limit');
    // Over what is left on the slot.
    const slot = await draft(owner, { slotId: DIWALI_WHATSAPP_SLOT, budget: '20000.01' });
    const sl = (await owner.post(`/v1/campaigns/${slot.id}/submit`).expect(200)).body;
    expect(sl.status).toBe('awaiting_approval');
  });

  it('nobody approves their own; the approver and time are recorded; a change after approval needs approval again with the diff', async () => {
    await rules(owner, { always: true, maxAudience: null, maxBudget: null }).expect(200);
    const mine = await draft(manager, { budget: '3000', startsOn: '2026-12-01', endsOn: '2027-01-26' });
    const waiting = (await manager.post(`/v1/campaigns/${mine.id}/submit`).expect(200)).body;
    expect((await manager.post(`/v1/inbox/${waiting.inboxRequestId}/approve`).send({}).expect(403)).body.error.code).toBe('own_request');
    await owner.post(`/v1/inbox/${waiting.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    const approved = (await manager.get(`/v1/campaigns/${mine.id}`).expect(200)).body;
    expect(approved.status).toBe('running');
    expect(approved.approval).toMatchObject({ mode: 'inbox', by: { name: 'Priya Sharma' } });
    expect(approved.approval.at).toBeTruthy();
    const log = (await manager.get(`/v1/campaigns/${mine.id}/activity`).expect(200)).body.items;
    expect(log[0]).toMatchObject({ event: 'approved', actor: { name: 'Priya Sharma' } });

    // A name change is not material: still Running.
    expect((await manager.patch(`/v1/campaigns/${mine.id}`).send({ name: `${mine.name} renamed` }).expect(200)).body.status).toBe('running');
    // A budget change is: back to Awaiting approval, version 2, the diff in the Inbox.
    const changed = (await manager.patch(`/v1/campaigns/${mine.id}`).send({ budget: '4000' }).expect(200)).body;
    expect(changed).toMatchObject({ status: 'awaiting_approval', version: 2 });
    const item = (await owner.get(`/v1/inbox/${changed.inboxRequestId}`).expect(200)).body;
    expect(item.before).toMatchObject({ budget: 'INR 3,000' });
    expect(item.after).toMatchObject({ budget: 'INR 4,000' });
    expect(JSON.stringify(item)).toContain('campaign_change');
    await owner.post(`/v1/inbox/${changed.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await manager.get(`/v1/campaigns/${mine.id}`).expect(200)).body).toMatchObject({ status: 'running', approvedVersion: 2 });
    // Pause and resume.
    expect((await manager.post(`/v1/campaigns/${mine.id}/status`).send({ action: 'pause' }).expect(200)).body.status).toBe('paused');
    expect((await manager.post(`/v1/campaigns/${mine.id}/status`).send({ action: 'resume' }).expect(200)).body.status).toBe('running');
    await rules(owner, { always: false, maxAudience: 5000, maxBudget: '100000' }).expect(200);
  });

  it('the plan hierarchy shows campaigns under their slots', async () => {
    const tree = (await owner.get(`/v1/plans/${LOTUS_PLAN}/hierarchy`).expect(200)).body;
    const lines = tree.budget.quarters.flatMap((quarter: { lines: unknown[] }) => quarter.lines);
    const diwali = lines.find((line: { slotId: string }) => line.slotId === DIWALI_WHATSAPP_SLOT);
    expect(diwali.campaigns.map((c: { name: string }) => c.name)).toContain('Diwali offer');
    expect(diwali.campaign).toMatchObject({ name: 'Diwali offer' });
  });

  it('the scheduler moves Scheduled → Running → Completed by the company’s time zone (Dubai)', async () => {
    await rules(desertOwner, { always: false, maxAudience: null, maxBudget: null }).expect(200);
    const created = (await desertOwner.post('/v1/campaigns').send({ name: 'Scheduler', objective: 'event', segmentIds: ['5e900000-0000-4000-8000-200000000010'], channels: ['email'], message: 'Hi', startsOn: '2027-01-10', endsOn: '2027-01-12', budget: '10' }).expect(201)).body;
    expect((await desertOwner.post(`/v1/campaigns/${created.id}/submit`).expect(200)).body.status).toBe('scheduled');
    const service = app.get(CampaignsService);
    await service.runSchedule(DESERT_BLOOM_ID, new Date('2027-01-09T19:30:00Z')); // 23:30 in Dubai, 9 Jan
    expect((await desertOwner.get(`/v1/campaigns/${created.id}`).expect(200)).body.status).toBe('scheduled');
    await service.runSchedule(DESERT_BLOOM_ID, new Date('2027-01-09T20:30:00Z')); // 00:30 in Dubai, 10 Jan
    expect((await desertOwner.get(`/v1/campaigns/${created.id}`).expect(200)).body.status).toBe('running');
    await service.runSchedule(DESERT_BLOOM_ID, new Date('2027-01-12T20:30:00Z')); // 13 Jan in Dubai
    expect((await desertOwner.get(`/v1/campaigns/${created.id}`).expect(200)).body.status).toBe('completed');
    const log = (await desertOwner.get(`/v1/campaigns/${created.id}/activity`).expect(200)).body.items.map((i: { event: string }) => i.event);
    expect(log).toEqual(expect.arrayContaining(['started', 'ended']));
    // The seeded Ramadan campaign still waits in the Inbox.
    expect((await desertOwner.get(`/v1/campaigns/${RAMADAN}`).expect(200)).body.status).toBe('awaiting_approval');
    await rules(desertOwner, { always: true, maxAudience: 5000, maxBudget: '50000' }).expect(200);
  });

  it('list: search and filters, figures, saved views per person, CSV export neutralised', async () => {
    await draft(manager, { name: '=HYPERLINK("http://x")' });
    const all = (await manager.get('/v1/campaigns').expect(200)).body;
    const diwali = all.items.find((item: { id: string }) => item.id === DIWALI);
    // M04-02: Spent and Leads now come from the seeded activities (the wave-1 figures stay the fallback).
    expect(diwali).toMatchObject({ status: 'running', channels: ['email', 'whatsapp'], budget: '180000', leads: 247, leadsSource: 'activities', spentSource: 'activities' });
    expect(diwali.spent).not.toBeNull();
    expect((await manager.get('/v1/campaigns?q=diwali').expect(200)).body.items.map((i: { name: string }) => i.name)).toContain('Diwali offer');
    expect((await manager.get('/v1/campaigns?status=completed').expect(200)).body.items.every((i: { status: string }) => i.status === 'completed')).toBe(true);
    expect((await manager.get('/v1/campaigns?channel=whatsapp').expect(200)).body.items.every((i: { channels: string[] }) => i.channels.includes('whatsapp'))).toBe(true);
    expect((await manager.get(`/v1/campaigns?plan=${LOTUS_PLAN}&from=2027-01-01`).expect(200)).body.items.some((i: { id: string }) => i.id === DIWALI)).toBe(false);

    const view = (await manager.post('/v1/campaigns/views').send({ name: 'Running WhatsApp', query: { status: 'running', channel: 'whatsapp', bad: 'x' } }).expect(201)).body;
    expect(view.query).toEqual({ status: 'running', channel: 'whatsapp' });
    await manager.post('/v1/campaigns/views').send({ name: 'running whatsapp', query: {} }).expect(409);
    expect((await manager.get('/v1/campaigns/views').expect(200)).body.items.map((v: { name: string }) => v.name)).toContain('Running WhatsApp');
    expect((await marketer.get('/v1/campaigns/views').expect(200)).body.items.map((v: { name: string }) => v.name)).not.toContain('Running WhatsApp');
    await marketer.delete(`/v1/campaigns/views/${view.id}`).expect(404);
    await manager.delete(`/v1/campaigns/views/${view.id}`).expect(200);

    const csv = await manager.get('/v1/campaigns/export').expect(200);
    expect(csv.headers['content-type']).toContain('text/csv');
    expect(csv.text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(csv.text).toContain('Diwali offer,running,email whatsapp');
  });

  it('bulk Pause / Archive gives a result per campaign', async () => {
    const one = await draft(manager);
    const result = (await manager.post('/v1/campaigns/bulk').send({ action: 'pause', ids: [DIWALI, one.id, '00000000-0000-4000-8000-000000000000'] }).expect(200)).body.results;
    expect(result[0]).toMatchObject({ id: DIWALI, ok: true, status: 'paused' });
    expect(result[1]).toMatchObject({ ok: false, code: 'campaign_transition_refused' });
    expect(result[1].message).toBeTruthy();
    expect(result[2]).toMatchObject({ ok: false, code: 'not_found' });
    const archived = (await manager.post('/v1/campaigns/bulk').send({ action: 'archive', ids: [one.id, REPUBLIC] }).expect(200)).body.results;
    expect(archived.every((r: { ok: boolean }) => r.ok)).toBe(true);
    await manager.post(`/v1/campaigns/${DIWALI}/status`).send({ action: 'resume' }).expect(200);
    await manager.post('/v1/campaigns/bulk').send({ action: 'delete', ids: [DIWALI] }).expect(400);
  });

  it('permissions, agency brand scope and company isolation', async () => {
    await viewer.get('/v1/campaigns').expect(200);
    await viewer.get(`/v1/campaigns/${DIWALI}`).expect(200);
    await viewer.post('/v1/campaigns').send({ name: 'x', objective: 'sales' }).expect(403);
    await viewer.post('/v1/campaigns/bulk').send({ action: 'pause', ids: [DIWALI] }).expect(403);
    await viewer.post(`/v1/campaigns/${DIWALI}/status`).send({ action: 'pause' }).expect(403);
    // Agency (Lotus Home only): sees the Lotus Home campaign, not the company-wide ones; needs a brand.
    const seen = (await agency.get('/v1/campaigns').expect(200)).body.items.map((i: { id: string }) => i.id);
    expect(seen).toContain(DIWALI);
    expect(seen).not.toContain(REPUBLIC);
    await agency.get(`/v1/campaigns/${REPUBLIC}`).expect(404);
    const noBrand = await agency.post('/v1/campaigns').send({ name: 'Agency', objective: 'sales' }).expect(400);
    expect(noBrand.body.error.fields[0].field).toBe('brandId');
    // Desert Bloom never sees Lotus Retail’s campaigns.
    await desertOwner.get(`/v1/campaigns/${DIWALI}`).expect(404);
    expect((await desertOwner.get('/v1/campaigns').expect(200)).body.items.map((i: { id: string }) => i.id)).not.toContain(DIWALI);
    await desertOwner.patch(`/v1/campaigns/${DIWALI}`).send({ name: 'x' }).expect(404);
    const rows = await asAdmin((client) => client.query(`SELECT count(*)::int AS n FROM campaigns.activity WHERE campaign_id = $1`, [DIWALI]));
    expect(rows.rows[0].n).toBeGreaterThan(0);
  });
});
