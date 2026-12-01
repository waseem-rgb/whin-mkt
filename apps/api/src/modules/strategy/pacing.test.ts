// M03-06: pacing — the forecast maths (unit) and the alerts over the API: 80 % and over-forecast,
// idempotent, cleared when resolved, Inbox notices and the bell, the suggested fix as a change
// request (never a direct edit), permissions and company isolation.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, DESERT_OWNER, LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { forecastLine, lineDates, type PacedLine, suggestMove } from './pacing-rules.js';
import { PACING_ALERT, PacingService } from './pacing.service.js';

describe('M03-06 forecast maths (unit, exact decimals)', () => {
  const line = { budget: '1000', actual: '300', committed: '100', startsOn: '2026-11-01', endsOn: '2026-11-30' };
  it('linear run-rate of actual since the start, projected to the end, plus committed', () => {
    expect(forecastLine(line, '2026-11-10')).toMatchObject({ used: '400', usedPercent: 40, forecast: '1000', elapsedDays: 10, totalDays: 30, levels: [] });
    expect(forecastLine({ ...line, actual: '310.01' }, '2026-11-10')).toMatchObject({ forecast: '1030.03', levels: ['over_forecast'] });
    expect(forecastLine({ ...line, actual: '100', committed: '700' }, '2026-11-10')).toMatchObject({ used: '800', forecast: '1000', levels: ['used_80'] });
  });
  it('edges: no spend, a future start, an ended line, a zero budget', () => {
    expect(forecastLine({ ...line, actual: '0', committed: '0' }, '2026-11-10')).toMatchObject({ forecast: '0', levels: [] });
    expect(forecastLine({ ...line, actual: '0', committed: '900' }, '2026-10-01')).toMatchObject({ forecast: '900', elapsedDays: 0, levels: ['used_80'] });
    expect(forecastLine({ ...line, actual: '600' }, '2026-12-15')).toMatchObject({ forecast: '700', levels: [] });
    expect(forecastLine({ ...line, budget: '0', actual: '1', committed: '0' }, '2026-11-10').levels).toEqual(['used_80', 'over_forecast']);
  });
  it('a line runs in its fiscal quarter inside the plan', () => {
    expect(lineDates('Q3', { startsOn: '2026-04-01', endsOn: '2027-03-31' }, 4)).toEqual({ startsOn: '2026-10-01', endsOn: '2026-12-31' });
    expect(lineDates('P1', { startsOn: '2026-11-05', endsOn: '2026-12-20' }, 4)).toEqual({ startsOn: '2026-11-05', endsOn: '2026-12-20' });
  });
  it('suggested move: the same period first, rounded up to 1,000 within the donor’s room; none without room', () => {
    const paced = (slotId: string, period: string, budget: string, forecast: string, levels: PacedLine['levels'] = []): PacedLine => ({ slotId, period, campaignName: slotId, channel: 'ads', budget, forecast, levels });
    const target = paced('a', 'Q3', '10000', '10500', ['over_forecast']);
    const lines = [target, paced('b', 'Q4', '90000', '0'), paced('c', 'Q3', '5000', '1000'), paced('d', 'Q3', '9000', '9500', ['over_forecast'])];
    expect(suggestMove(target, lines)).toEqual({ fromSlotId: 'c', toSlotId: 'a', amount: '1000', headroom: '4000', needed: '500' });
    expect(suggestMove(target, [target, paced('c', 'Q3', '5000', '4700')])).toBeNull();
    expect(suggestMove(paced('x', 'Q3', '100', '100'), lines)).toBeNull();
  });
});

describe('M03-06 pacing alerts over the API', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;
  let desert: request.Agent;
  let plan: { id: string; version: { lines: { slotId: string; campaignName: string }[] } };
  let entryA: string;
  const slot = (name: string) => plan.version.lines.find((line) => line.campaignName === name)!.slotId;
  const alertRows = () => asAdmin(async (client) => (await client.query(`SELECT level, status, slot_id, inbox_request_id FROM planning.pacing_alerts WHERE plan_id = $1 ORDER BY level`, [plan.id])).rows);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    desert = await signedIn(app, mailer, DESERT_OWNER);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    // A custom plan for Q3 of Lotus's fiscal year, seen on 30 October (30 of 92 days gone):
    // A runs over, B is at 81 %, C has room.
    app.get(PacingService).testToday = '2026-10-30';
    const lines = [
      { period: 'Q3', campaignName: 'Pace A', channel: 'ads', amount: '10000' },
      { period: 'Q3', campaignName: 'Pace B', channel: 'email', amount: '10000' },
      { period: 'Q3', campaignName: 'Pace C', channel: 'whatsapp', amount: '50000' },
    ];
    const created = (await manager.post('/v1/plans').send({ name: 'Pacing test plan', periodType: 'custom', startsOn: '2026-10-01', endsOn: '2026-12-31', total: '70000', goals: [{ metric: 'leads', target: '100' }], lines }).expect(201)).body;
    const submitted = (await manager.post(`/v1/plans/${created.id}/submit`).send({}).expect(200)).body;
    await owner.post(`/v1/inbox/${submitted.version.inboxRequestId}/approve`).send({}).expect(200);
    plan = (await manager.get(`/v1/plans/${created.id}`).expect(200)).body;
    const add = async (amount: string, status: string, slotId: string) => (await manager.post('/v1/spend/entries').send({ date: '2026-10-20', amount, vendor: 'Pacing', status, planId: plan.id, slotId }).expect(201)).body.id as string;
    entryA = await add('3500', 'actual', slot('Pace A'));
    await add('500', 'actual', slot('Pace B'));
    await add('7600', 'committed', slot('Pace B'));
  });
  afterAll(async () => {
    // Leave Lotus without this file's alerts and notices.
    await asAdmin(async (client) => {
      await client.query(`UPDATE inbox.requests SET status = 'withdrawn' WHERE type = $1 AND status = 'awaiting_approval'`, [PACING_ALERT]);
      await client.query(`UPDATE planning.pacing_alerts SET status = 'resolved', resolved_at = now() WHERE status <> 'resolved'`);
      if (plan) await client.query(`UPDATE planning.plans SET status = 'closed' WHERE id = $1`, [plan.id]);
    });
    app.get(PacingService).testToday = null;
    await app?.close();
  });

  it('forecasts per line; ≥ 80 % and forecast over budget raise one alert each, with an Inbox notice', async () => {
    const pacing = (await viewer.get(`/v1/plans/${plan.id}/pacing`).expect(200)).body;
    const byName = (name: string) => pacing.lines.find((line: { campaignName: string }) => line.campaignName === name);
    expect(byName('Pace A')).toMatchObject({ used: '3500', forecast: '10733.33', usedPercent: 35, levels: ['over_forecast'] });
    expect(byName('Pace B')).toMatchObject({ used: '8100', forecast: '9133.33', usedPercent: 81, levels: ['used_80'] });
    expect(byName('Pace C')).toMatchObject({ forecast: '0', levels: [] });
    expect(pacing.alerts.map((alert: { level: string; campaignName: string }) => `${alert.campaignName}:${alert.level}`).sort()).toEqual(['Pace A:over_forecast', 'Pace B:used_80']);
    // The viewer sees, but may not act: no suggestion for them.
    expect(pacing.suggestions).toEqual([]);
    const rows = await alertRows();
    expect(rows.every((row) => row.status === 'open' && row.inbox_request_id)).toBe(true);
    const notice = (await owner.get(`/v1/inbox/${rows[0].inbox_request_id}`).expect(200)).body;
    expect(notice).toMatchObject({ type: PACING_ALERT, notice: true, requestedBy: { type: 'agent', agentName: 'Strategist agent' } });
    expect(notice.can).toMatchObject({ approve: true, sendBack: false, reject: false });
    expect((await owner.post(`/v1/inbox/${rows[0].inbox_request_id}/reject`).send({ comment: 'no' }).expect(409)).body.error.code).toBe('notice_acknowledge_only');
  });

  it('idempotent: checking again (twice a day) adds no alert and no notice', async () => {
    const count = async () => asAdmin(async (client) => (await client.query(`SELECT count(*)::int AS n FROM inbox.requests WHERE type = $1 AND record_id = $2`, [PACING_ALERT, plan.id])).rows[0].n as number);
    const before = await count();
    await app.get(PacingService).check(LOTUS_ID);
    await app.get(PacingService).check(LOTUS_ID);
    await viewer.get(`/v1/plans/${plan.id}/pacing`).expect(200);
    expect(await count()).toBe(before);
    expect(await alertRows()).toHaveLength(2);
  });

  it('the bell: people who see budgets get the notices; others and other companies do not', async () => {
    const bell = (await viewer.get('/v1/bell').expect(200)).body;
    expect(bell.items.filter((item: { planId: string }) => item.planId === plan.id)).toHaveLength(2);
    expect(bell.count).toBeGreaterThanOrEqual(2);
    expect((await agency.get('/v1/bell').expect(200)).body).toEqual({ count: 0, items: [] });
    expect((await desert.get('/v1/bell').expect(200)).body.items.some((item: { planId: string }) => item.planId === plan.id)).toBe(false);
    await desert.get(`/v1/plans/${plan.id}/pacing`).expect(404);
  });

  it('suggested fix: Accept opens a change request (the locked plan is untouched); Undo withdraws it; Dismiss stays dismissed', async () => {
    const pacing = (await manager.get(`/v1/plans/${plan.id}/pacing`).expect(200)).body;
    expect(pacing.suggestions).toHaveLength(1);
    const [suggestion] = pacing.suggestions;
    expect(suggestion).toMatchObject({ agent: 'strategist', status: 'proposed', confidence: '0.80', proposed: { amount: '1000', needed: '733.33', fromSlotId: slot('Pace C'), toSlotId: slot('Pace A'), currency: 'INR' } });
    expect(suggestion.reasons.map((reason: { code: string }) => reason.code)).toEqual(['pacing_forecast_over', 'pacing_donor_room', 'pacing_change_request']);
    await viewer.post(`/v1/ai/suggestions/${suggestion.id}/accept`).send({}).expect(403);

    const accepted = (await manager.post(`/v1/ai/suggestions/${suggestion.id}/accept`).send({}).expect(200)).body;
    expect(accepted.status).toBe('accepted');
    const changed = (await manager.get(`/v1/plans/${plan.id}`).expect(200)).body;
    expect(changed.status).toBe('approved');
    expect(changed.version.lines.map((line: { amount: string }) => line.amount)).toEqual(['10000', '10000', '50000']);
    expect(changed.pending).toMatchObject({ status: 'draft', reason: expect.stringContaining('Pacing: move INR 1000') });
    expect(changed.pending.lines.map((line: { amount: string }) => line.amount)).toEqual(['11000', '10000', '49000']);

    await manager.post(`/v1/ai/suggestions/${suggestion.id}/undo`).send({}).expect(200);
    expect((await manager.get(`/v1/plans/${plan.id}`).expect(200)).body.pending).toBeNull();

    // After Undo a fresh suggestion is offered; Dismiss leaves no change and is not offered again.
    const fresh = (await manager.get(`/v1/plans/${plan.id}/pacing`).expect(200)).body.suggestions[0];
    expect(fresh.id).not.toBe(suggestion.id);
    await manager.post(`/v1/ai/suggestions/${fresh.id}/dismiss`).send({}).expect(200);
    const after = (await manager.get(`/v1/plans/${plan.id}/pacing`).expect(200)).body;
    expect(after.suggestions).toEqual([]);
    expect((await manager.get(`/v1/plans/${plan.id}`).expect(200)).body.pending).toBeNull();
  });

  it('Acknowledge closes the notice (not raised again); a line back on pace is resolved and its notice withdrawn', async () => {
    const rows = await alertRows();
    const b = rows.find((row) => row.level === 'used_80')!;
    await manager.post(`/v1/inbox/${b.inbox_request_id}/approve`).send({}).expect(200);
    await app.get(PacingService).check(LOTUS_ID);
    expect((await alertRows()).find((row) => row.level === 'used_80')).toMatchObject({ status: 'acknowledged' });
    const bell = (await viewer.get('/v1/bell').expect(200)).body.items.filter((item: { planId: string }) => item.planId === plan.id);
    expect(bell.map((item: { status: string }) => item.status).sort()).toEqual(['acknowledged', 'open']);

    const a = rows.find((row) => row.level === 'over_forecast')!;
    await manager.post(`/v1/spend/entries/${entryA}/remove`).expect(200);
    await app.get(PacingService).check(LOTUS_ID);
    expect((await alertRows()).find((row) => row.level === 'over_forecast')).toMatchObject({ status: 'resolved' });
    expect((await owner.get(`/v1/inbox/${a.inbox_request_id}`).expect(200)).body.status).toBe('withdrawn');
    const left = (await viewer.get(`/v1/plans/${plan.id}/pacing`).expect(200)).body.alerts;
    expect(left.map((alert: { level: string }) => alert.level)).toEqual(['used_80']);
  });
});
