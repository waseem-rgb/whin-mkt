// M04 system test fixes (docs/reviews/M04-system-test/report.md), each with its regression test:
// MF1 budget decimals by currency (and the same exact amount in the Inbox), MF2 budget line or plan
// change after approval = re-approval with the line in the diff, MF3 channels and dates kept
// consistent with activities and A/B tests (calendar move shifts Draft/Scheduled tests, checked
// again), MF4 the A/B winner and the send to the rest only with a Running campaign, CW1 no Resubmit
// for a sent-back campaign request, CW2 control characters in names, CW3 activities locked while
// the campaign waits, CW5 sharing a view needs campaigns:edit, CW6 Cancelled activities spend
// nothing, CW7 ICS SEQUENCE and LAST-MODIFIED.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_MARKETER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { readAbInput } from './ab-rules.js';
import { AbTestsService } from './ab-tests.service.js';
import { readActivityInput } from './activity-rules.js';
import { materialDiff, readInput } from './campaign-rules.js';
import { buildIcs } from './ics.js';
import { isPlainName } from './name-rules.js';

const LOTUS_PLAN = '91a00000-0000-4000-8000-110000000000';
const DIWALI_WHATSAPP_SLOT = '91a00000-0000-4000-8000-410000000001';
const REPUBLIC_EMAIL_SLOT = '91a00000-0000-4000-8000-410000000003';
const VIP_LIST = '5e900000-0000-4000-8000-100000000010';
const unique = () => Math.random().toString(36).slice(2, 7);
/** A day in India's time zone, `days` from today. */
const istDay = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);
const at = (local: string) => new Date(`${local}:00+05:30`);
type Problem = { field: string; code: string };

describe('M04 system test fixes: rules', () => {
  it('MF1: a budget has no more decimals than the currency allows', () => {
    const problems: Problem[] = [];
    readInput({ budget: '150000.005' }, 'INR', problems as never);
    expect(problems).toEqual([{ field: 'budget', code: 'field_invalid' }]);
    const ok: Problem[] = [];
    expect(readInput({ budget: '150000.50' }, 'INR', ok as never).budget).toBe('150000.5');
    expect(readInput({ budget: '10.005' }, 'KWD', ok as never).budget).toBe('10.005');
    expect(ok).toEqual([]);
  });

  it('MF2: the plan and budget line are material; an older snapshot without them is not compared', () => {
    const base = () => ({ segmentIds: [] as string[], channels: [] as never[], message: '', startsOn: null, endsOn: null, budget: '1' });
    expect(materialDiff({ ...base(), planId: 'p', slotId: 'a' }, { ...base(), planId: 'p', slotId: 'b' }).after).toEqual({ slotId: 'b' });
    expect(materialDiff(base(), { ...base(), planId: 'p', slotId: 'b' }).after).toEqual({});
  });

  it('CW2: names are one line without control characters (campaign, activity, A/B test)', () => {
    expect(isPlainName('Diwali offer · دیوالی · दिवाली')).toBe(true);
    for (const bad of ['Line1\nBEGIN:VEVENT', 'Bell\u0007', 'Tab\there', 'Sep\u2028x', 'C1\u0085x']) expect(isPlainName(bad)).toBe(false);
    const problems: Problem[] = [];
    readInput({ name: 'Line1\nBEGIN:VEVENT' }, 'INR', problems as never);
    readActivityInput({ name: 'Bell\u0007' }, 'INR', problems as never);
    readAbInput({ name: 'Two\r\nlines' }, problems as never);
    expect(problems).toEqual([
      { field: 'name', code: 'field_invalid' },
      { field: 'name', code: 'field_invalid' },
      { field: 'name', code: 'field_invalid' },
    ]);
  });

  it('CW7: ICS events carry SEQUENCE and LAST-MODIFIED (UTC)', () => {
    const ics = buildIcs({
      calendarName: 'x',
      now: new Date('2026-12-02T00:00:00Z'),
      events: [{ uid: 'a@x', kind: 'timed', start: new Date('2026-12-05T04:30:00Z'), end: new Date('2026-12-05T05:00:00Z'), summary: 'A', sequence: 3, lastModified: new Date('2026-12-01T10:15:00Z') }],
    });
    expect(ics).toContain('\r\nSEQUENCE:3\r\n');
    expect(ics).toContain('\r\nLAST-MODIFIED:20261201T101500Z\r\n');
  });
});

describe('M04 system test fixes over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let marketer: request.Agent;
  let viewer: request.Agent;
  let service: AbTestsService;
  /** Campaigns this file puts on the Diwali budget line: archived afterwards (other tests read what is left on it). */
  const onDiwaliLine: string[] = [];
  let seededRunning: string[] = [];

  const rules = (body: Record<string, unknown>) => owner.put('/v1/campaigns/approval-rules').send(body).expect(200);
  async function campaign(agent: request.Agent, extra: Record<string, unknown> = {}) {
    const body = { name: `Fix ${unique()}`, objective: 'sales', segmentIds: [VIP_LIST], channels: ['email', 'whatsapp'], message: 'Brief', startsOn: istDay(0), endsOn: istDay(20), budget: '5000', ...extra };
    return (await agent.post('/v1/campaigns').send(body).expect(201)).body;
  }
  const emailTest = (overrides: Record<string, unknown> = {}) => ({
    name: `Subject ${unique()}`,
    // M27-01: these tests check the M04 behaviour (practice: nothing sent).
    delivery: 'practice',
    variable: 'subject',
    channel: 'email',
    metric: 'open',
    testPercent: '20',
    waitHours: 4,
    fallback: 'pick_best',
    startsAt: `${istDay(1)}T10:00`,
    variants: [
      { share: '50', subject: 'Winter offers inside', content: 'Our winter range is here. Unsubscribe any time.' },
      { share: '50', subject: 'Your winter picks', content: 'Our winter range is here. Unsubscribe any time.' },
    ],
    ...overrides,
  });
  const setTest = (id: string, status: string, audience = 10_000) => asAdmin((client) => client.query(`UPDATE campaigns.ab_tests SET status = $2, audience = $3 WHERE id = $1`, [id, status, audience]));

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    service = app.get(AbTestsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    marketer = await signedIn(app, mailer, LOTUS_MARKETER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    // runDue decides every due Lotus test; keep the seeded Running ones (their fixed decide date has passed) out of reach so other files still see them as seeded.
    seededRunning = (await asAdmin((client) => client.query<{ id: string }>(`UPDATE campaigns.ab_tests SET decide_at = decide_at + interval '100 years' WHERE tenant_id = $1 AND status = 'running' RETURNING id`, [LOTUS_ID]))).rows.map((row) => row.id);
  });
  afterAll(async () => {
    await asAdmin((client) => client.query(`UPDATE campaigns.ab_tests SET decide_at = decide_at - interval '100 years' WHERE id = ANY($1::uuid[])`, [seededRunning]));
    await asAdmin((client) => client.query(`UPDATE campaigns.campaigns SET status = 'archived' WHERE id = ANY($1::uuid[])`, [onDiwaliLine]));
    await owner.put('/v1/campaigns/approval-rules').send({ always: false, maxAudience: 5000, maxBudget: '100000' });
    await app?.close();
  });

  it('MF1: budget and the approval rule refuse extra decimals; the Inbox shows the same exact amount in the reasons and the summary', async () => {
    const c = await campaign(manager);
    const refused = await manager.patch(`/v1/campaigns/${c.id}`).send({ budget: '150000.005' }).expect(400);
    expect(refused.body.error.fields).toEqual([expect.objectContaining({ field: 'budget', code: 'field_invalid' })]);
    await manager.post('/v1/campaigns').send({ name: 'x', objective: 'sales', budget: '1.001' }).expect(400);
    expect((await owner.put('/v1/campaigns/approval-rules').send({ always: false, maxAudience: null, maxBudget: '100000.005' }).expect(400)).body.error.fields[0].field).toBe('maxBudget');
    await rules({ always: false, maxAudience: null, maxBudget: '100000' });
    await manager.patch(`/v1/campaigns/${c.id}`).send({ budget: '150000.50' }).expect(200);
    const waiting = (await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body;
    expect(waiting.status).toBe('awaiting_approval');
    const item = (await owner.get(`/v1/inbox/${waiting.inboxRequestId}`).expect(200)).body;
    expect(item.after.budget).toBe('INR 1,50,000.50');
    const reason = item.reasons.find((r: { code: string }) => r.code === 'campaign_budget_over_rule');
    expect(reason.text).toContain('INR 1,50,000.50');
  });

  it('MF2: moving an approved campaign to another budget line, or off its plan, needs approval again; the line shows in the diff and the over-the-line rule applies to the new one', async () => {
    await rules({ always: true, maxAudience: null, maxBudget: null });
    const c = await campaign(manager, { planId: LOTUS_PLAN, slotId: REPUBLIC_EMAIL_SLOT, startsOn: '2027-01-20', endsOn: '2027-01-26', channels: ['email'] });
    onDiwaliLine.push(c.id);
    const waiting = (await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body;
    await owner.post(`/v1/inbox/${waiting.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body).toMatchObject({ status: 'scheduled', version: 1 });
    const moved = (await manager.patch(`/v1/campaigns/${c.id}`).send({ slotId: DIWALI_WHATSAPP_SLOT }).expect(200)).body;
    expect(moved).toMatchObject({ status: 'awaiting_approval', version: 2 });
    const item = (await owner.get(`/v1/inbox/${moved.inboxRequestId}`).expect(200)).body;
    expect(item.before.budgetLine).toContain('Republic Day');
    expect(item.after.budgetLine).toContain('Diwali');
    expect(JSON.stringify(item.reasons)).toContain('campaign_change');
    await owner.post(`/v1/inbox/${moved.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    // Off the plan: approval again too.
    const off = (await manager.patch(`/v1/campaigns/${c.id}`).send({ planId: null }).expect(200)).body;
    expect(off).toMatchObject({ status: 'awaiting_approval', version: 3, planId: null, slotId: null });

    // Within the rules: a move to a line with less left than the budget gives the over-the-line reason.
    await rules({ always: false, maxAudience: null, maxBudget: null });
    const free = await campaign(owner, { planId: LOTUS_PLAN, slotId: REPUBLIC_EMAIL_SLOT, startsOn: '2027-01-20', endsOn: '2027-01-26', channels: ['email'], budget: '25000' });
    onDiwaliLine.push(free.id);
    expect((await owner.post(`/v1/campaigns/${free.id}/submit`).expect(200)).body.status).toBe('scheduled');
    const over = (await owner.patch(`/v1/campaigns/${free.id}`).send({ slotId: DIWALI_WHATSAPP_SLOT }).expect(200)).body;
    expect(over.status).toBe('awaiting_approval');
    expect(JSON.stringify((await manager.get(`/v1/inbox/${over.inboxRequestId}`).expect(200)).body.reasons)).toContain('campaign_over_slot');
    // A line already over-committed by other campaigns (negative remainder) still gives the reason, not an error.
    const second = await campaign(owner, { planId: LOTUS_PLAN, slotId: DIWALI_WHATSAPP_SLOT, startsOn: '2027-01-20', endsOn: '2027-01-26', channels: ['email'], budget: '1' });
    onDiwaliLine.push(second.id);
    const overCommitted = (await owner.post(`/v1/campaigns/${second.id}/submit`).expect(200)).body;
    expect(overCommitted.status).toBe('awaiting_approval');
    expect(JSON.stringify((await manager.get(`/v1/inbox/${overCommitted.inboxRequestId}`).expect(200)).body.reasons)).toContain('campaign_over_slot');
  });

  it('MF3: a channel still used by an activity or an A/B test cannot leave the campaign', async () => {
    const c = await campaign(manager);
    const wa = (await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'whatsapp', name: 'WA broadcast', startsAt: `${istDay(2)}T11:00`, endsAt: `${istDay(2)}T11:30` }).expect(201)).body;
    const refused = (await manager.patch(`/v1/campaigns/${c.id}`).send({ channels: ['email'] }).expect(409)).body.error;
    expect(refused).toMatchObject({ code: 'campaign_channel_in_use', details: { channels: ['whatsapp'], activities: ['WA broadcast'], abTests: [] } });
    await manager.patch(`/v1/campaigns/${c.id}/activities/${wa.id}`).send({ status: 'cancelled' }).expect(200);
    const t = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(emailTest({ channel: 'whatsapp', variable: 'content', metric: 'click', variants: [{ share: '50', content: 'Winter offers. Reply STOP to opt out.' }, { share: '50', content: 'New winter picks. Reply STOP to opt out.' }] })).expect(201)).body;
    expect((await manager.patch(`/v1/campaigns/${c.id}`).send({ channels: ['email'] }).expect(409)).body.error.details.abTests).toEqual([t.name]);
    await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/status`).send({ action: 'cancel' }).expect(200);
    expect((await manager.patch(`/v1/campaigns/${c.id}`).send({ channels: ['email'] }).expect(200)).body.channels).toEqual(['email']);
  });

  it('MF3: dates must hold every unfinished A/B test; a calendar move shifts Draft and Scheduled tests (refused into the past) and is refused for a running test it would leave outside', async () => {
    const c = await campaign(manager, { channels: ['email'] });
    const t = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(emailTest({ startsAt: `${istDay(5)}T10:00` })).expect(201)).body;
    const outside = (await manager.patch(`/v1/campaigns/${c.id}`).send({ endsOn: istDay(4) }).expect(409)).body.error;
    expect(outside).toMatchObject({ code: 'campaign_ab_tests_outside', details: { tests: [expect.objectContaining({ name: t.name })] } });
    // The calendar move takes the Draft test along (same wall-clock time), and its digest changes.
    await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 3 }).expect(200);
    const shifted = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0];
    expect(shifted).toMatchObject({ startsAt: `${istDay(8)}T10:00`, decideAt: `${istDay(8)}T14:00` });
    const log = (await manager.get(`/v1/campaigns/${c.id}/activity`).expect(200)).body.items.map((i: { event: string }) => i.event);
    expect(log).toContain('ab_tests_moved');
    // A Scheduled test may not be moved into the past.
    const soon = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(emailTest({ startsAt: `${istDay(4)}T10:00` })).expect(201)).body;
    await setTest(soon.id, 'scheduled');
    const past = (await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: -5 }).expect(409)).body.error;
    expect(past).toMatchObject({ code: 'campaign_move_ab_refused', details: { tests: [{ name: soon.name, why: 'start_passed' }] } });
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.startsOn).toBe(istDay(3));
    // A Running test does not move: a move that leaves it outside is refused.
    await setTest(soon.id, 'running');
    expect((await manager.post(`/v1/campaigns/${c.id}/reschedule`).send({ shiftDays: 30 }).expect(409)).body.error.code).toBe('campaign_ab_tests_outside');
  });

  it('MF4: the winner and the send to the rest wait while the campaign is not Running, then go ahead once it runs again; a manual pick is refused', async () => {
    await rules({ always: false, maxAudience: 5000, maxBudget: '100000' });
    const c = await campaign(manager, { channels: ['email'] });
    expect((await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body.status).toBe('running');
    const t = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(emailTest()).expect(201)).body;
    await setTest(t.id, 'scheduled');
    await service.runDue(LOTUS_ID, at(`${istDay(1)}T10:00`));
    await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/results`).send({ variants: [{ sent: 1000, opens: 200, clicks: 20, orders: 2 }, { sent: 1000, opens: 250, clicks: 25, orders: 3 }] }).expect(200);
    await manager.post(`/v1/campaigns/${c.id}/status`).send({ action: 'pause' }).expect(200);
    const pick = await manager.post(`/v1/campaigns/${c.id}/ab-tests/${t.id}/winner`).send({ label: 'B' }).expect(409);
    expect(pick.body.error.code).toBe('ab_test_campaign_not_running');
    // The wait ends while Paused: nothing decided, nothing recorded for the rest; logged once.
    expect(await service.runDue(LOTUS_ID, at(`${istDay(1)}T14:00`))).toBe(0);
    expect(await service.runDue(LOTUS_ID, at(`${istDay(1)}T14:05`))).toBe(0);
    const waiting = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0];
    expect(waiting).toMatchObject({ status: 'running', winner: null, restStep: null, waitsForCampaign: true, can: { pick: false } });
    const log = (await manager.get(`/v1/campaigns/${c.id}/activity`).expect(200)).body.items.map((i: { event: string }) => i.event);
    expect(log.filter((e: string) => e === 'ab_decision_waits')).toHaveLength(1);
    expect(log).not.toContain('ab_winner_picked');
    // Running again: decided at the next run, the rest at that moment.
    await manager.post(`/v1/campaigns/${c.id}/status`).send({ action: 'resume' }).expect(200);
    expect(await service.runDue(LOTUS_ID, at(`${istDay(1)}T15:00`))).toBe(1);
    expect(await service.runDue(LOTUS_ID, at(`${istDay(1)}T15:01`))).toBe(0);
    const done = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items[0];
    expect(done).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'significant' }, restStep: { at: `${istDay(1)}T15:00`, recorded: true }, waitsForCampaign: false });

    // A Draft campaign's test (forced to Running): the pick is refused, nothing recorded.
    const draft = await campaign(manager, { channels: ['email'] });
    const forced = (await manager.post(`/v1/campaigns/${draft.id}/ab-tests`).send(emailTest()).expect(201)).body;
    await setTest(forced.id, 'running');
    expect((await manager.post(`/v1/campaigns/${draft.id}/ab-tests/${forced.id}/winner`).send({ label: 'A' }).expect(409)).body.error.code).toBe('ab_test_campaign_not_running');
    // A Completed campaign: the scheduler cancels the test instead of sending to the rest.
    await manager.post(`/v1/campaigns/${c.id}/status`).send({ action: 'complete' }).expect(200);
    const late = (await asAdmin((client) => client.query<{ id: string }>(`INSERT INTO campaigns.ab_tests (tenant_id, campaign_id, name, variable, channel, metric, test_percent, wait_hours, fallback, variants, starts_at, last_send_at, decide_at, status, audience, created_by_name)
      SELECT tenant_id, campaign_id, 'Late', variable, channel, metric, test_percent, wait_hours, fallback, variants, starts_at, last_send_at, decide_at, 'running', 10000, 'x' FROM campaigns.ab_tests WHERE id = $1 RETURNING id`, [t.id]))).rows[0]!.id;
    await service.runDue(LOTUS_ID, at(`${istDay(1)}T16:00`));
    const cancelled = (await manager.get(`/v1/campaigns/${c.id}/ab-tests`).expect(200)).body.items.find((x: { id: string }) => x.id === late);
    expect(cancelled).toMatchObject({ status: 'cancelled', winner: null, restStep: null });
  });

  it('CW1: a sent-back campaign request is not resubmitted from the Inbox; submitting the campaign again closes it and raises a new one', async () => {
    await rules({ always: true, maxAudience: null, maxBudget: null });
    const c = await campaign(manager, { channels: ['email'] });
    const first = (await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body;
    await owner.post(`/v1/inbox/${first.inboxRequestId}/send-back`).send({ comment: 'Lower the budget' }).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.status).toBe('draft');
    const mine = (await manager.get(`/v1/inbox/${first.inboxRequestId}`).expect(200)).body;
    expect(mine.can).toMatchObject({ resubmit: false, withdraw: true });
    expect((await manager.post(`/v1/inbox/${first.inboxRequestId}/resubmit`).send({}).expect(409)).body.error.code).toBe('resubmit_from_record');
    await manager.patch(`/v1/campaigns/${c.id}`).send({ budget: '4000' }).expect(200);
    const second = (await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body;
    expect(second.status).toBe('awaiting_approval');
    expect(second.inboxRequestId).not.toBe(first.inboxRequestId);
    expect((await manager.get(`/v1/inbox/${first.inboxRequestId}`).expect(200)).body.status).toBe('withdrawn');
    await owner.post(`/v1/inbox/${second.inboxRequestId}/approve`).send({}).expect((res) => expect(res.status).toBeLessThan(300));
    expect((await manager.get(`/v1/campaigns/${c.id}`).expect(200)).body.status).toBe('running');
  });

  it('CW2 and CW3: names with control characters are refused; activities are locked while the campaign waits (results still welcome)', async () => {
    await manager.post('/v1/campaigns').send({ name: 'Line1\nBEGIN:VEVENT', objective: 'sales' }).expect(400);
    const c = await campaign(manager, { channels: ['email'] });
    await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'email', name: 'Bell\u0007', startsAt: `${istDay(2)}T11:00`, endsAt: `${istDay(2)}T11:30` }).expect(400);
    await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(emailTest({ name: 'Two\nlines' })).expect(400);
    const a = (await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'email', name: 'Mail', startsAt: `${istDay(2)}T11:00`, endsAt: `${istDay(2)}T11:30` }).expect(201)).body;
    await rules({ always: true, maxAudience: null, maxBudget: null });
    expect((await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body.status).toBe('awaiting_approval');
    const waitingCode = (res: request.Response) => res.body.error.code;
    expect(waitingCode(await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'email', name: 'More', startsAt: `${istDay(3)}T11:00`, endsAt: `${istDay(3)}T11:30` }).expect(409))).toBe('activity_campaign_waiting');
    expect(waitingCode(await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ startsAt: `${istDay(3)}T11:00`, endsAt: `${istDay(3)}T11:30` }).expect(409))).toBe('activity_campaign_waiting');
    expect(waitingCode(await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ cost: '10' }).expect(409))).toBe('activity_campaign_waiting');
    expect(waitingCode(await manager.delete(`/v1/campaigns/${c.id}/activities/${a.id}`).expect(409))).toBe('activity_campaign_waiting');
    expect((await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ status: 'draft', cost: null, reach: 120, resultNote: 'Early figures' }).expect(200)).body.reach).toBe(120);
    expect((await manager.get(`/v1/campaigns/${c.id}/activities`).expect(200)).body.can.edit).toBe(false);
  });

  it('CW5: a Viewer saves private views but cannot share one with the company', async () => {
    await viewer.post('/v1/campaigns/views').send({ name: `Shared ${unique()}`, query: {}, shared: true }).expect(403);
    const own = (await viewer.post('/v1/campaigns/views').send({ name: `Mine ${unique()}`, query: { status: 'running' } }).expect(201)).body;
    expect(own).toMatchObject({ shared: false, mine: true });
    await viewer.delete(`/v1/campaigns/views/${own.id}`).expect(200);
    const shared = (await marketer.post('/v1/campaigns/views').send({ name: `Team ${unique()}`, query: {}, shared: true }).expect(201)).body;
    expect(shared.shared).toBe(true);
    await marketer.delete(`/v1/campaigns/views/${shared.id}`).expect(200);
  });

  it('CW6: a Cancelled activity spends nothing (totals and the budget check); back from Cancelled it counts again', async () => {
    const c = await campaign(manager, { channels: ['email'], budget: '5000' });
    const slot = { startsAt: `${istDay(2)}T11:00`, endsAt: `${istDay(2)}T11:30` };
    const first = (await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'social', name: 'Reel', cost: '4000', ...slot }).expect(201)).body;
    await manager.patch(`/v1/campaigns/${c.id}/activities/${first.id}`).send({ status: 'cancelled' }).expect(200);
    expect((await manager.get(`/v1/campaigns/${c.id}/activities`).expect(200)).body.totals.cost).toBeNull();
    await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'social', name: 'Post', cost: '4000', ...slot }).expect(201);
    expect((await manager.get(`/v1/campaigns/${c.id}/activities`).expect(200)).body.totals.cost).toBe('4000');
    expect((await manager.patch(`/v1/campaigns/${c.id}/activities/${first.id}`).send({ status: 'scheduled' }).expect(409)).body.error.code).toBe('activity_over_budget');
  });

  it('CW7: the ICS SEQUENCE goes up when an activity moves; LAST-MODIFIED is there', async () => {
    await rules({ always: false, maxAudience: 5000, maxBudget: '100000' });
    const c = await campaign(manager, { channels: ['email'], startsOn: '2027-05-03', endsOn: '2027-05-20' });
    const a = (await manager.post(`/v1/campaigns/${c.id}/activities`).send({ type: 'social', name: 'Seq', startsAt: '2027-05-05T11:00', endsAt: '2027-05-05T11:30' }).expect(201)).body;
    const block = (text: string) => text.split('BEGIN:VEVENT').find((part) => part.includes(`UID:activity-${a.id}@whin-mkt`))!;
    const url = `/v1/calendar/export?from=2027-05-01&to=2027-05-31&campaign=${c.id}`;
    const before = block((await manager.get(url).expect(200)).text);
    expect(before).toContain('SEQUENCE:0');
    expect(before).toMatch(/LAST-MODIFIED:\d{8}T\d{6}Z/);
    await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ startsAt: '2027-05-06T11:00', endsAt: '2027-05-06T11:30' }).expect(200);
    expect(block((await manager.get(url).expect(200)).text)).toContain('SEQUENCE:1');
    // A name change is not a reschedule.
    await manager.patch(`/v1/campaigns/${c.id}/activities/${a.id}`).send({ name: 'Seq renamed' }).expect(200);
    expect(block((await manager.get(url).expect(200)).text)).toContain('SEQUENCE:1');
  });
});
