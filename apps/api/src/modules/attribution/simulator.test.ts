// M28-08 through the API: the budget simulator on the latest practice mix model — the current spend
// and the best split of the same total, a forecast of any weekly budget with its interval, budgets
// beyond what the data saw, saved scenarios (plan:edit, audited), no model yet, and who may use it.
import type { INestApplication } from '@nestjs/common';
import type request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { AGENCY, LOTUS_ID, LOTUS_OWNER, LOTUS_VIEWER } from '../../../test/sample-data.js';
import { asAdmin, createTestApp, RecordingMailer, resetSignInLimits, signedIn } from '../../../test/test-app.js';
import { JobsService } from '../../background/jobs.service.js';
import { MMM_JOB } from './mmm.service.js';

type Band = { mean: number; low: number; high: number };

describe('M28-08 budget simulator', () => {
  let app: INestApplication;
  const mailer = new RecordingMailer();
  let owner: request.Agent;
  let viewer: request.Agent;
  let agency: request.Agent;

  beforeAll(async () => {
    await resetSignInLimits();
    app = await createTestApp(mailer);
    owner = await signedIn(app, mailer, LOTUS_OWNER);
    viewer = await signedIn(app, mailer, LOTUS_VIEWER);
    agency = await signedIn(app, mailer, AGENCY);
    await agency.put('/v1/session/company').send({ companyId: LOTUS_ID }).expect(200);
    await asAdmin(async (client) => {
      await client.query(`DELETE FROM platform.jobs WHERE type = $1 AND status = 'waiting'`, [MMM_JOB]);
      await client.query(`DELETE FROM attribution.mmm_runs WHERE tenant_id = $1`, [LOTUS_ID]);
    });
  }, 60_000);

  afterAll(async () => {
    await asAdmin((client) => client.query(`DELETE FROM attribution.mmm_runs WHERE tenant_id = $1`, [LOTUS_ID]));
    await app?.close();
  });

  it('has nothing to simulate before a model is fitted', async () => {
    const empty = (await owner.get('/v1/attribution/simulator?source=practice').expect(200)).body;
    expect(empty).toMatchObject({ source: 'practice', status: 'no_model', scenarios: [] });
    const refused = await owner.post('/v1/attribution/simulator/forecast').send({ source: 'practice', budget: {} }).expect(409);
    expect(refused.body.error.code).toBe('mmm_no_model');
  });

  it('forecasts weekly budgets on the practice model, with the best split of the same total', async () => {
    await owner.post('/v1/attribution/mmm/runs').send({ source: 'practice' }).expect(202);
    expect(await app.get(JobsService).runDue(undefined, 10, [MMM_JOB])).toBe(1);

    const overview = (await viewer.get('/v1/attribution/simulator?source=practice').expect(200)).body;
    expect(overview).toMatchObject({ status: 'ready', currency: 'INR', canSave: false, stretch: 1.5 });
    expect(overview.channels.map((channel: { key: string }) => channel.key)).toEqual(['email', 'paid_search', 'paid_social']);
    for (const channel of overview.channels) expect(channel.limit).toBeCloseTo(channel.weeklyMax * 1.5, 1);
    const inside = (band: Band) => band.low <= band.mean && band.mean <= band.high;
    expect(inside(overview.current.expected.total)).toBe(true);
    // The best split spends the same total and is expected to bring at least as much.
    expect(overview.best.total).toBeCloseTo(overview.current.total, 0);
    expect(overview.best.expected.total.mean).toBeGreaterThanOrEqual(overview.current.expected.total.mean - 1);

    // More money for email (the best return) brings more; nothing for any channel brings nothing.
    const base = overview.current.budget as Record<string, number>;
    const more = (await owner.post('/v1/attribution/simulator/forecast').send({ source: 'practice', budget: { ...base, email: base.email! * 1.3 } }).expect(200)).body;
    expect(more.expected.total.mean).toBeGreaterThan(overview.current.expected.total.mean);
    expect(more.beyond).toEqual([]);
    // Change vs the current split and return per 1 spent, with 90% intervals from paired draws.
    expect(more.vsCurrent.mean).toBeGreaterThan(0);
    expect(inside(more.vsCurrent)).toBe(true);
    expect(inside(more.roi)).toBe(true);
    expect(more.vsCurrent.mean).toBeCloseTo(more.expected.total.mean - overview.current.expected.total.mean, 0);
    expect(overview.current.vsCurrent).toEqual({ mean: 0, low: 0, high: 0 });
    expect(inside(overview.best.vsCurrent)).toBe(true);
    // Paired draws: the change is far surer than the difference of the two separate intervals.
    expect(more.vsCurrent.high - more.vsCurrent.low).toBeLessThan(more.expected.total.high - more.expected.total.low);
    const none = (await owner.post('/v1/attribution/simulator/forecast').send({ source: 'practice', budget: {} }).expect(200)).body;
    expect(none.total).toBe(0);
    expect(none.expected.total).toEqual({ mean: 0, low: 0, high: 0 });
    expect(none.roi).toBeNull();
    // Far beyond what the data saw: still answered, and flagged.
    const huge = (await owner.post('/v1/attribution/simulator/forecast').send({ source: 'practice', budget: { paid_social: 10_000_000 } }).expect(200)).body;
    expect(huge.beyond).toEqual(['paid_social']);

    const wrong = await owner.post('/v1/attribution/simulator/forecast').send({ source: 'practice', budget: { tv: 100, email: -1 } }).expect(400);
    expect(wrong.body.error.fields.map((field: { field: string }) => field.field).sort()).toEqual(['budget.email', 'budget.tv']);
  });

  it('saves and deletes scenarios with plan:edit, audited; a Viewer only reads', async () => {
    const overview = (await owner.get('/v1/attribution/simulator?source=practice').expect(200)).body;
    await viewer.post('/v1/attribution/simulator/scenarios').send({ source: 'practice', name: 'Viewer plan', budget: overview.best.budget }).expect(403);
    await owner.post('/v1/attribution/simulator/scenarios').send({ source: 'practice', name: ' ', budget: overview.best.budget }).expect(400);
    const saved = (await owner.post('/v1/attribution/simulator/scenarios').send({ source: 'practice', name: 'Q1 shift to email', budget: overview.best.budget }).expect(201)).body;
    expect(saved).toMatchObject({ name: 'Q1 shift to email', source: 'practice', currency: 'INR', current: true });
    expect(saved.expected.total.mean).toBeCloseTo(overview.best.expected.total.mean, 0);
    const listed = (await viewer.get('/v1/attribution/simulator?source=practice').expect(200)).body.scenarios;
    expect(listed.map((item: { id: string }) => item.id)).toEqual([saved.id]);
    expect((await owner.get('/v1/attribution/simulator?source=company').expect(200)).body.scenarios).toEqual([]);

    await viewer.delete(`/v1/attribution/simulator/scenarios/${saved.id}`).expect(403);
    await owner.delete(`/v1/attribution/simulator/scenarios/${saved.id}`).expect(204);
    await owner.delete(`/v1/attribution/simulator/scenarios/${saved.id}`).expect(404);
    const audit = await asAdmin((client) =>
      client.query<{ action: string }>(`SELECT action FROM audit.entries WHERE tenant_id = $1 AND record_type = 'budget_scenario' AND record_id = $2 ORDER BY occurred_at`, [LOTUS_ID, saved.id]),
    );
    expect(audit.rows.map((row) => row.action)).toEqual(['create', 'delete']);
  });

  it('refuses people without budget access for every brand and a wrong source', async () => {
    await agency.get('/v1/attribution/simulator').expect(403);
    await agency.post('/v1/attribution/simulator/forecast').send({ source: 'practice', budget: {} }).expect(403);
    await owner.get('/v1/attribution/simulator?source=tv').expect(400);
  });
});
