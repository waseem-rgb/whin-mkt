// M27-03 over the API: the sample-size calculator (any signed-in person who can see campaigns; bad
// figures refused by field), a sequential test that stops early on a clear difference ("early"), a
// fixed test that never stops early and waits for its planned end, a Bayesian test that shows the
// probability to be best, and the guardrails before any automatic winner: a plan not reached and a
// broken split (sample ratio) each leave the decision to a person (Inbox), whatever the fallback says.
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOTUS_ID, LOTUS_MANAGER, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { backdateCampaigns, parkOtherTests, unparkTests } from '../../../test/park-ab-tests.js';
import { AbTestsService } from '../campaigns/ab-tests.service.js';

const VIP_LIST = '5e900000-0000-4000-8000-100000000010';
const unique = () => Math.random().toString(36).slice(2, 7);
const istDay = (days: number) => new Date(Date.now() + 5.5 * 3_600_000 + days * 86_400_000).toISOString().slice(0, 10);

describe('M27-03 statistics through the API', () => {
  const mailer = new RecordingMailer();
  let app: INestApplication;
  let owner: request.Agent;
  let manager: request.Agent;
  let viewer: request.Agent;
  let service: AbTestsService;
  let parked: string[] = [];
  const tomorrow = istDay(1);
  const at = (local: string) => new Date(`${local}:00+05:30`);

  // One running campaign for every test here (fewer rows for the files that list all campaigns).
  let shared: { id: string } | null = null;
  async function runningCampaign(): Promise<{ id: string }> {
    if (!shared) shared = await newRunningCampaign();
    return shared as { id: string };
  }
  async function newRunningCampaign() {
    const body = { name: `Stats ${unique()}`, objective: 'sales', segmentIds: [VIP_LIST], channels: ['email'], message: 'Brief', startsOn: istDay(0), endsOn: istDay(20), budget: '5000' };
    const c = (await manager.post('/v1/campaigns').send(body).expect(201)).body;
    expect((await manager.post(`/v1/campaigns/${c.id}/submit`).expect(200)).body.status).toBe('running');
    return c;
  }
  const test = (overrides: Record<string, unknown> = {}) => ({
    name: `Subject ${unique()}`,
    delivery: 'practice',
    variable: 'subject',
    channel: 'email',
    metric: 'open',
    testPercent: '20',
    waitHours: 4,
    fallback: 'pick_best',
    startsAt: `${tomorrow}T10:00`,
    variants: [
      { share: '50', subject: 'Winter offers inside', content: 'Our winter range is here. Unsubscribe any time.' },
      { share: '50', subject: 'Your winter picks', content: 'Our winter range is here. Unsubscribe any time.' },
    ],
    ...overrides,
  });
  type Made = { id: string; name: string };
  /** Tests made, scheduled and started together (a later start would let the scheduler look at the earlier ones' simulated figures). */
  async function started(campaignId: string, ...all: Record<string, unknown>[]) {
    const made: Made[] = [];
    for (const overrides of all) made.push((await manager.post(`/v1/campaigns/${campaignId}/ab-tests`).send(test(overrides)).expect(201)).body);
    await asAdmin((client) => client.query(`UPDATE campaigns.ab_tests SET status = 'scheduled', audience = 10000 WHERE id = ANY($1::uuid[])`, [made.map((t) => t.id)]));
    await service.runDue(LOTUS_ID, at(`${tomorrow}T10:00`));
    return made as [Made, Made];
  }
  const one = async (campaignId: string, id: string) => (await manager.get(`/v1/campaigns/${campaignId}/ab-tests`).expect(200)).body.items.find((t: { id: string }) => t.id === id);
  const figures = (campaignId: string, id: string, variants: Record<string, number>[]) => manager.post(`/v1/campaigns/${campaignId}/ab-tests/${id}/results`).send({ variants }).expect(200);

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    service = app.get(AbTestsService);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    manager = await signedIn(app, mailer, LOTUS_MANAGER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    await owner.put('/v1/campaigns/approval-rules').send({ always: false, maxAudience: 5000, maxBudget: '100000' }).expect(200);
    // The scheduler runs for every Lotus test: the ones already there stay out of reach (restored after).
    parked = await parkOtherTests(LOTUS_ID);
  });
  afterAll(async () => {
    await unparkTests(parked);
    if (shared) await backdateCampaigns([shared.id]);
    await app?.close();
  });

  it('the sample-size calculator: people per variant, total and days; Bonferroni for more variants; bad figures by field', async () => {
    const two = (await viewer.post('/v1/experiments/sample-size').send({ baselinePct: 20, minLiftPct: 10, variants: 2, confidencePct: 95, powerPct: 80, dailyPeople: 1000 }).expect(200)).body;
    expect(two).toMatchObject({ perVariant: 6510, total: 13020, days: 14 });
    const three = (await viewer.post('/v1/experiments/sample-size').send({ baselinePct: 20, minLiftPct: 10, variants: 3, confidencePct: 95, powerPct: 80, dailyPeople: null }).expect(200)).body;
    expect(three.perVariant).toBeGreaterThan(two.perVariant);
    expect(three.days).toBeNull();
    const bad = await viewer.post('/v1/experiments/sample-size').send({ baselinePct: 0, minLiftPct: 10, variants: 12, confidencePct: 95, powerPct: 80 }).expect(400);
    expect(bad.body.error.fields.map((f: { field: string }) => f.field)).toEqual(['baselinePct', 'variants']);
    // A lift that would take the rate past 100 %.
    expect((await viewer.post('/v1/experiments/sample-size').send({ baselinePct: 60, minLiftPct: 100, variants: 2, confidencePct: 95, powerPct: 80 }).expect(400)).body.error.fields[0].field).toBe('minLiftPct');
    // Signed out: refused.
    expect([401, 403]).toContain((await request(app.getHttpServer()).post('/v1/experiments/sample-size').send({})).status);
  });

  it('a method is chosen per test; a bad method or plan is refused by field', async () => {
    const c = await runningCampaign();
    const bad = await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ method: 'peeking', plannedPerVariant: 0 })).expect(400);
    expect(bad.body.error.fields.map((f: { field: string }) => f.field)).toEqual(['method', 'plannedPerVariant']);
    const made = (await manager.post(`/v1/campaigns/${c.id}/ab-tests`).send(test({ method: 'bayesian' })).expect(201)).body;
    expect(made).toMatchObject({ method: 'bayesian', plannedPerVariant: null, assessment: null });
    const changed = (await manager.patch(`/v1/campaigns/${c.id}/ab-tests/${made.id}`).send({ method: 'fixed', plannedPerVariant: 6510 }).expect(200)).body;
    expect(changed).toMatchObject({ method: 'fixed', plannedPerVariant: 6510 });
  });

  it('sequential stops early on a clear difference; fixed waits for its end on the same figures', async () => {
    const c = await runningCampaign();
    const [seq, fixed] = await started(c.id, { method: 'sequential' }, { method: 'fixed' });
    const clear = [{ sent: 1000, opens: 200, clicks: 20, orders: 2 }, { sent: 1000, opens: 300, clicks: 30, orders: 3 }];
    await figures(c.id, seq.id, clear);
    await figures(c.id, fixed.id, clear);
    // 11:00, three hours before the planned decision.
    await service.runDue(LOTUS_ID, at(`${tomorrow}T11:00`));
    const early = await one(c.id, seq.id);
    expect(early).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'early' }, method: 'sequential' });
    expect(early.winner.p).toBeLessThan(0.05);
    const waiting = await one(c.id, fixed.id);
    expect(waiting).toMatchObject({ status: 'running', winner: null, assessment: { method: 'fixed', leader: 'B', recommendation: { code: 'wait_for_end' } } });
    expect(waiting.assessment.lift).toMatchObject({ arm: 'B', against: 'A' });
    expect(waiting.assessment.lift.diff).toBeCloseTo(0.1, 10);
    expect(waiting.assessment.confidence).toBeGreaterThan(0.99);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T14:00`));
    expect(await one(c.id, fixed.id)).toMatchObject({ status: 'completed', winner: { label: 'B', reason: 'significant' } });
    // The early stop is audited like any winner.
    const audit = await asAdmin((client) => client.query(`SELECT after FROM audit.entries WHERE record_type = 'ab_test' AND record_id = $1 AND action = 'update' ORDER BY seq`, [seq.id]));
    expect(JSON.stringify(audit.rows.map((row) => row.after))).toContain('early');
  });

  it('Bayesian: the probability each variant is best; level figures keep running', async () => {
    const c = await runningCampaign();
    const [t] = await started(c.id, { method: 'bayesian' });
    await figures(c.id, t.id, [{ sent: 1000, opens: 200, clicks: 20, orders: 2 }, { sent: 1000, opens: 205, clicks: 20, orders: 2 }]);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T11:00`));
    const view = await one(c.id, t.id);
    expect(view).toMatchObject({ status: 'running', assessment: { method: 'bayesian', winner: null, recommendation: { code: 'keep_running' } } });
    expect(view.assessment.bayes.probBest.A + view.assessment.bayes.probBest.B).toBeCloseTo(1, 5);
    expect(view.assessment.bayes.probBest.B).toBeGreaterThan(0.5);
  });

  it('guardrails before any automatic winner: a plan not reached, or a broken split, goes to a person', async () => {
    const c = await runningCampaign();
    const [planned, split] = await started(c.id, { method: 'fixed', plannedPerVariant: 5000 }, { method: 'fixed' });
    await figures(c.id, planned.id, [{ sent: 1000, opens: 200, clicks: 20, orders: 2 }, { sent: 1000, opens: 300, clicks: 30, orders: 3 }]);
    // 50 / 50 planned, 1000 against 1400 measured: the split is broken.
    await figures(c.id, split.id, [{ sent: 1000, opens: 200, clicks: 20, orders: 2 }, { sent: 1400, opens: 420, clicks: 30, orders: 3 }]);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T14:00`));
    const short = await one(c.id, planned.id);
    // The plan was not reached: no winner by the maths; the fallback (pick the best) still decides.
    expect(short.winner).toMatchObject({ label: 'B', reason: 'fallback_best' });
    expect(short.assessment.guardrails).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'enough_plan', passed: false, params: { have: 1000, need: 5000 } })]));
    const broken = await one(c.id, split.id);
    expect(broken).toMatchObject({ status: 'needs_decision', winner: null, guardrail: 'sample_ratio', assessment: { recommendation: { code: 'check_setup' } } });
    const detail = (await owner.get(`/v1/inbox/${broken.inboxRequestId}`).expect(200)).body;
    expect(JSON.stringify(detail.reasons)).toContain('ab_guardrail');
  });

  it('fix round 1: a fixed test without a plan and too few people (5 against 5) picks no winner by the maths', async () => {
    const c = await runningCampaign();
    const [ask, best] = await started(c.id, { method: 'fixed', fallback: 'ask_person' }, { method: 'fixed', fallback: 'pick_best' });
    const few = [{ sent: 5, opens: 0, clicks: 0, orders: 0 }, { sent: 5, opens: 5, clicks: 0, orders: 0 }];
    await figures(c.id, ask.id, few);
    await figures(c.id, best.id, few);
    await service.runDue(LOTUS_ID, at(`${tomorrow}T14:00`));
    const asked = await one(c.id, ask.id);
    expect(asked).toMatchObject({ status: 'needs_decision', winner: null });
    expect(asked.assessment.winner).toBeNull();
    expect(asked.assessment.guardrails).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'enough_people', passed: false })]));
    // The fallback still decides, but not as a significant winner.
    expect((await one(c.id, best.id)).winner).toMatchObject({ label: 'B', reason: 'fallback_best' });
  });
});
